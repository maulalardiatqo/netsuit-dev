/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 */
define(['N/search', 'N/log'], (search, log) => {

    let cachedBomRevId = null;
    let cachedBomData = {};

    const getBomData = (bomRevId) => {
        if (cachedBomRevId === bomRevId && Object.keys(cachedBomData).length > 0) {
            return cachedBomData;
        }

        const bomData = {};
        const bomrevisionSearchObj = search.create({
            type: 'bomrevision',
            filters: [
                ['internalid', 'anyof', bomRevId]
            ],
            columns: [
                search.createColumn({ name: 'item', join: 'component' }),
                search.createColumn({ name: 'quantity', join: 'component' })
            ]
        });

        bomrevisionSearchObj.run().each((result) => {
            const item = result.getValue({ name: 'item', join: 'component' });
            const quantity = parseFloat(result.getValue({ name: 'quantity', join: 'component' })) || 0;

            if (item && quantity > 0) {
                bomData[item] = quantity;
            }
            return true;
        });

        cachedBomRevId = bomRevId;
        cachedBomData = bomData;
        return bomData;
    };

    const calculateBuildableQty = (currentRecord) => {
        const bomRevId = currentRecord.getValue({ fieldId: 'billofmaterialsrevision' });

        if (!bomRevId) {
            cachedBomRevId = null;
            cachedBomData = {};
            currentRecord.setValue({
                fieldId: 'custbody_abj_pdt_buildable_qty',
                value: '',
                ignoreFieldChange: true
            });
            return;
        }

        const bomData = getBomData(bomRevId);
        if (Object.keys(bomData).length === 0) {
            return;
        }

        const lineCount = currentRecord.getLineCount({ sublistId: 'item' });
        let minQty = Infinity;
        let hasMatchedItem = false;

        for (let i = 0; i < lineCount; i++) {
            const sublistItem = currentRecord.getSublistValue({
                sublistId: 'item',
                fieldId: 'item',
                line: i
            });
            const qtyOnHand = parseFloat(currentRecord.getSublistValue({
                sublistId: 'item',
                fieldId: 'quantityonhand',
                line: i
            })) || 0;

            if (bomData[sublistItem]) {
                const bomQty = bomData[sublistItem];
                const calculatedQty = Math.floor(qtyOnHand / bomQty);
                log.debug('calculatedQty', calculatedQty);

                if (calculatedQty < minQty) {
                    minQty = calculatedQty;
                }
                hasMatchedItem = true;
            }
        }

        log.debug('hasMatchedItem', hasMatchedItem);

        currentRecord.setValue({
            fieldId: 'custbody_abj_pdt_buildable_qty',
            value: hasMatchedItem ? minQty : '',
            ignoreFieldChange: true
        });
    };

    const fieldChanged = (scriptContext) => {
        if (scriptContext.fieldId === 'billofmaterialsrevision') {
            calculateBuildableQty(scriptContext.currentRecord);
        }
    };

    const sublistChanged = (scriptContext) => {
        if (scriptContext.sublistId === 'item') {
            calculateBuildableQty(scriptContext.currentRecord);
        }
    };

    return {
        fieldChanged,
        sublistChanged
    };
});