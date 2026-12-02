/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 * @description Melakukan pembulatan 2 desimal pada field quantity untuk
 *              Work Order, Work Order Issue, dan Work Order Completion.
 */
define(['N/record', 'N/log'], (record, log) => {

    const RECORD_TYPES = {
        WORK_ORDER: 'workorder',
        WORK_ORDER_ISSUE: 'workorderissue',
        WORK_ORDER_COMPLETION: 'workordercompletion'
    };

    const SUBLISTS = {
        ITEM: 'item',
        COMPONENT: 'component',
        OPERATION: 'operation',
        INVENTORY_ASSIGNMENT: 'inventoryassignment'
    };

    const FIELDS = {
        QUANTITY: 'quantity',
        QUANTITY_REMAINING: 'quantityremaining',
        HEADER_INV_DETAIL: 'inventorydetail',
        COMP_INV_DETAIL: 'componentinventorydetail'
    };

    /**
     * Entry point afterSubmit
     * @param {Object} context
     * @param {Record} context.newRecord
     * @param {string} context.type
     */
    const afterSubmit = (context) => {
        const supportedEvents = [
            context.UserEventType.CREATE,
            context.UserEventType.EDIT,
            context.UserEventType.XEDIT
        ];

        if (!supportedEvents.includes(context.type)) {
            return;
        }

        const { type: recordType, id: recordId } = context.newRecord;

        if (!recordId) {
            return;
        }

        try {
            const loadedRecord = record.load({
                type: recordType,
                id: recordId,
                isDynamic: false
            });

            let isModified = false;

            switch (recordType) {
                case RECORD_TYPES.WORK_ORDER:
                    isModified = processWorkOrder(loadedRecord);
                    break;

                case RECORD_TYPES.WORK_ORDER_ISSUE:
                    isModified = processWorkOrderIssue(loadedRecord);
                    break;

                case RECORD_TYPES.WORK_ORDER_COMPLETION:
                    isModified = processWorkOrderCompletion(loadedRecord);
                    break;

                default:
                    return;
            }

            if (isModified) {
                loadedRecord.save({
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                });

                log.audit({
                    title: 'Quantity Rounded Successfully',
                    details: `Record Type: ${recordType} | ID: ${recordId}`
                });
            }
        } catch (error) {
            log.error({
                title: `Error Rounding Quantities [${recordType} - ID: ${recordId}]`,
                details: error.message || JSON.stringify(error)
            });
        }
    };

    /**
     * 1. Work Order:
     * - Header: quantity
     * - Sublist 'item': quantity
     * @param {Record} rec
     * @returns {boolean}
     */
    const processWorkOrder = (rec) => {
        const isHeaderModified = roundBodyField(rec, FIELDS.QUANTITY);
        const isItemModified = roundSublistField(rec, SUBLISTS.ITEM, FIELDS.QUANTITY);

        return isHeaderModified || isItemModified;
    };

    /**
     * 2. Work Order Issue:
     * - Sublist 'component' -> Subrecord 'componentinventorydetail' -> Sublist 'inventoryassignment': quantity
     * @param {Record} rec
     * @returns {boolean}
     */
    const processWorkOrderIssue = (rec) => {
        let isModified = false;
        const lineCount = rec.getLineCount({ sublistId: SUBLISTS.COMPONENT });

        for (let line = 0; line < lineCount; line++) {
            const hasInvDetail = rec.hasSublistSubrecord({
                sublistId: SUBLISTS.COMPONENT,
                fieldId: FIELDS.COMP_INV_DETAIL,
                line
            });

            if (!hasInvDetail) {
                continue;
            }

            const invDetailSubrecord = rec.getSublistSubrecord({
                sublistId: SUBLISTS.COMPONENT,
                fieldId: FIELDS.COMP_INV_DETAIL,
                line
            });

            if (roundInventoryDetailSubrecord(invDetailSubrecord)) {
                isModified = true;
            }
        }

        return isModified;
    };

    /**
     * 3. Work Order Completion:
     * - Header: quantity
     * - Header Subrecord 'inventorydetail' -> Sublist 'inventoryassignment': quantity
     * - Sublist 'operation': quantityremaining
     * @param {Record} rec
     * @returns {boolean}
     */
    const processWorkOrderCompletion = (rec) => {
        const isHeaderModified = roundBodyField(rec, FIELDS.QUANTITY);
        const isOperationModified = roundSublistField(
            rec,
            SUBLISTS.OPERATION,
            FIELDS.QUANTITY_REMAINING
        );

        let isInvDetailModified = false;
        const hasHeaderInvDetail = rec.hasSubrecord({
            fieldId: FIELDS.HEADER_INV_DETAIL
        });

        if (hasHeaderInvDetail) {
            const invDetailSubrecord = rec.getSubrecord({
                fieldId: FIELDS.HEADER_INV_DETAIL
            });
            isInvDetailModified = roundInventoryDetailSubrecord(invDetailSubrecord);
        }

        return isHeaderModified || isOperationModified || isInvDetailModified;
    };

    // =========================================================================
    // Helper Functions
    // =========================================================================

    /**
     * Membulatkan field pada level body/header record.
     * @param {Record} rec
     * @param {string} fieldId
     * @returns {boolean}
     */
    const roundBodyField = (rec, fieldId) => {
        const currentVal = rec.getValue({ fieldId });
        const roundedVal = roundToTwoDecimals(currentVal);

        if (roundedVal !== null && roundedVal !== Number(currentVal)) {
            rec.setValue({ fieldId, value: roundedVal });
            return true;
        }

        return false;
    };

    /**
     * Membulatkan field pada seluruh baris di dalam suatu sublist.
     * @param {Record} rec
     * @param {string} sublistId
     * @param {string} fieldId
     * @returns {boolean}
     */
    const roundSublistField = (rec, sublistId, fieldId) => {
        let isModified = false;
        const lineCount = rec.getLineCount({ sublistId });

        if (lineCount <= 0) {
            return false;
        }

        for (let line = 0; line < lineCount; line++) {
            const currentVal = rec.getSublistValue({ sublistId, fieldId, line });
            const roundedVal = roundToTwoDecimals(currentVal);

            if (roundedVal !== null && roundedVal !== Number(currentVal)) {
                rec.setSublistValue({
                    sublistId,
                    fieldId,
                    line,
                    value: roundedVal
                });
                isModified = true;
            }
        }

        return isModified;
    };

    /**
     * Membulatkan quantity pada sublist inventoryassignment di dalam subrecord Inventory Detail.
     * @param {Record} invDetailSubrecord
     * @returns {boolean}
     */
    const roundInventoryDetailSubrecord = (invDetailSubrecord) => {
        if (!invDetailSubrecord) {
            return false;
        }

        return roundSublistField(
            invDetailSubrecord,
            SUBLISTS.INVENTORY_ASSIGNMENT,
            FIELDS.QUANTITY
        );
    };

    /**
     * Membulatkan angka ke 2 desimal dengan presisi aman.
     * @param {number|string|null} value
     * @returns {number|null}
     */
    const roundToTwoDecimals = (value) => {
        if (value === null || value === '' || isNaN(Number(value))) {
            return null;
        }

        const num = Number(value);
        return Math.round((num + Number.EPSILON) * 100) / 100;
    };

    return { afterSubmit };
});