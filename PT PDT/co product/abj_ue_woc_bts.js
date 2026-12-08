/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/search', 'N/log', 'N/task'], (record, search, log, task) => {

    // =========================================================================
    // 1. CONSTANTS & CONFIGURATION
    // =========================================================================
    const SUBLIST_CO_PRODUCT = 'recmachcustrecord_pdt_link_wo_completion';
    const SUBLIST_OPERATION = 'operation';
    const TARGET_SUBSIDIARY = '5';
    const ADJUSTMENT_TYPE_QC = 6;
    const ADJUSTMENT_ACCOUNT_ID = 467;

    const BATCH_BTS_SEARCH_TYPE = {
        AB: 'AB',
        WO: 'WO'
    };

    const BATCH_BTS_CONFIG_MAP = {
        '125': BATCH_BTS_SEARCH_TYPE.AB,
        '124': BATCH_BTS_SEARCH_TYPE.AB,
        '123': BATCH_BTS_SEARCH_TYPE.AB,
        '121': BATCH_BTS_SEARCH_TYPE.WO,
        '120': BATCH_BTS_SEARCH_TYPE.WO,
        '122': BATCH_BTS_SEARCH_TYPE.WO
    };

    // =========================================================================
    // 2. GENERAL PARSING & MATH HELPERS
    // =========================================================================
    const safeParseFloat = (val) => {
        if (val === null || val === undefined || val === '') return 0;
        return parseFloat(String(val).replace(/,/g, '').trim()) || 0;
    };

    const parseDelimitedQuantities = (delimitedStr) => {
        if (!delimitedStr) return [];
        return String(delimitedStr)
            .split('|')
            .map((part) => safeParseFloat(part));
    };

    const sumQuantities = (qtyArray) => {
        const total = qtyArray.reduce((acc, qty) => acc + (qty > 0 ? qty : 0), 0);
        return Number(total.toFixed(6));
    };

    const extractLookupValue = (fieldVal) => {
        if (Array.isArray(fieldVal)) {
            return fieldVal.length > 0 ? fieldVal[0].value : null;
        }
        return fieldVal || null;
    };

    // =========================================================================
    // 3. SHARED LOT NUMBER GENERATOR & INVENTORY NUMBER UPDATER MODULE
    //    Digunakan bersama oleh WOC BTS, QC Header, dan QC Co-Product Sublist
    // =========================================================================
    const createLotContext = (objRecord, recordId) => {
        const tranDateVal = objRecord.getValue({ fieldId: 'trandate' });
        const lotDate = !tranDateVal
            ? new Date()
            : (typeof tranDateVal === 'string' || tranDateVal instanceof String)
                ? new Date(tranDateVal)
                : tranDateVal;

        return {
            recordId: recordId ? Number(recordId) : null,
            createdFromId: objRecord.getValue({ fieldId: 'createdfrom' }) || null,
            lotDate,
            postingPeriod: objRecord.getValue({ fieldId: 'postingperiod' }),
            objRecord,
            laneValuesByLine: {},
            cache: {
                lotFormats: {},
                runningNumbers: {},
                batchBtsCounts: {},
                entityGroupInitialLot: undefined
            }
        };
    };

    /**
     * Load & sort Lot Format configuration based on targetItemId:
     * - Main Item (WOC & QC Header) -> WOC `item`
     * - Co-Product (QC Sublist)     -> Sublist `custrecord_pdt_item_result`
     */
    const getLotFormatConfigs = (targetItemId, cache) => {
        if (!targetItemId) return null;
        if (cache.lotFormats[targetItemId] !== undefined) {
            return cache.lotFormats[targetItemId];
        }

        let lotFormatId = null;
        try {
            const itemLookup = search.lookupFields({
                type: search.Type.ITEM,
                id: targetItemId,
                columns: ['custitem_aln_2_number_format']
            });
            lotFormatId = extractLookupValue(itemLookup.custitem_aln_2_number_format);
        } catch (e) {
            log.error('Error lookup item lot format', `Item ${targetItemId}: ${e.message}`);
        }

        if (!lotFormatId) {
            cache.lotFormats[targetItemId] = null;
            return null;
        }

        const configs = [];
        try {
            const lotRec = record.load({
                type: 'customrecord_aln_lot_format',
                id: lotFormatId,
                isDynamic: false
            });
            const lineCount = lotRec.getLineCount({ sublistId: 'recmachcustrecord_aln_lot_format' });

            for (let i = 0; i < lineCount; i++) {
                configs.push({
                    sno: Number(lotRec.getSublistValue({
                        sublistId: 'recmachcustrecord_aln_lot_format',
                        fieldId: 'custrecord_aln_sno',
                        line: i
                    }) || 0),
                    config: String(lotRec.getSublistValue({
                        sublistId: 'recmachcustrecord_aln_lot_format',
                        fieldId: 'custrecord_aln_config',
                        line: i
                    }) || '').trim(),
                    text: lotRec.getSublistValue({
                        sublistId: 'recmachcustrecord_aln_lot_format',
                        fieldId: 'custrecord_aln_text',
                        line: i
                    }) || ''
                });
            }
            configs.sort((a, b) => a.sno - b.sno);
        } catch (e) {
            log.error('Error loading customrecord_aln_lot_format', `ID ${lotFormatId}: ${e.message}`);
        }

        cache.lotFormats[targetItemId] = configs;
        return configs;
    };

    const getEntityGroupInitialLot = (objRecord, cache) => {
        if (cache.entityGroupInitialLot !== undefined) {
            return cache.entityGroupInitialLot;
        }

        let initialLot = '';
        const opLineCount = objRecord.getLineCount({ sublistId: SUBLIST_OPERATION });
        if (opLineCount > 0) {
            const operationName =
                objRecord.getSublistText({ sublistId: SUBLIST_OPERATION, fieldId: 'workcenter', line: 0 }) ||
                objRecord.getSublistValue({ sublistId: SUBLIST_OPERATION, fieldId: 'workcenter', line: 0 });

            if (operationName) {
                search.create({
                    type: 'entitygroup',
                    filters: [['groupname', 'is', operationName]],
                    columns: [search.createColumn({ name: 'custentity_abj_pdt_initial_lot' })]
                }).run().each((result) => {
                    initialLot = result.getValue({ name: 'custentity_abj_pdt_initial_lot' }) || '';
                    return false;
                });
            }
        }

        cache.entityGroupInitialLot = initialLot;
        return initialLot;
    };

    const getRunningNumber = (configCode, lotContext) => {
        const { postingPeriod, recordId, cache } = lotContext;
        if (!postingPeriod) return '';
        if (cache.runningNumbers[configCode] !== undefined) {
            return cache.runningNumbers[configCode];
        }

        const ruleMap = {
            '110': [
                ['type', 'anyof', 'WorkOrd'], 'AND',
                ['subsidiary', 'anyof', '5'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '103': [
                ['type', 'anyof', 'WorkOrd'], 'AND',
                ['subsidiary', 'anyof', '2'], 'AND',
                ['manufacturingrouting', 'anyof', '123', '124'], 'AND',
                ['item', 'anyof', '738'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '106': [
                ['type', 'anyof', 'WOCompl'], 'AND',
                ['subsidiary', 'anyof', '4'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '105': [
                ['subsidiary', 'anyof', '2'], 'AND',
                ['manufacturingrouting', 'anyof', '129', '130'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '109': [
                ['subsidiary', 'anyof', '2'], 'AND',
                ['manufacturingrouting', 'anyof', '126', '127'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '104': [
                ['subsidiary', 'anyof', '2'], 'AND',
                ['manufacturingrouting', 'anyof', '125'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ],
            '118': [
                ['type', 'anyof', 'WorkOrd'], 'AND',
                ['subsidiary', 'anyof', '2'], 'AND',
                ['manufacturingrouting', 'anyof', '128'], 'AND',
                ['postingperiod', 'abs', postingPeriod]
            ]
        };

        const baseFilters = ruleMap[configCode];
        if (!baseFilters) {
            cache.runningNumbers[configCode] = '';
            return '';
        }

        const filters = [...baseFilters];
        if (recordId) {
            filters.push('AND', ['internalidnumber', 'lessthan', recordId]);
        }

        let count = 0;
        search.create({
            type: 'transaction',
            settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
            filters,
            columns: [search.createColumn({ name: 'tranid', summary: 'COUNT' })]
        }).run().each((result) => {
            count = parseInt(result.getValue({ name: 'tranid', summary: 'COUNT' }) || '0', 10);
            return false;
        });

        const runNum = (count + 1).toString();
        cache.runningNumbers[configCode] = runNum;
        return runNum;
    };

    const buildLotNumber = (seqNum, lotConfigs, lotContext, lineIdx = 0, targetItemId = null) => {
        if (!lotConfigs || lotConfigs.length === 0) {
            return seqNum.toString();
        }

        const { lotDate, objRecord, cache, laneValuesByLine } = lotContext;
        const resolvedItemId = targetItemId || objRecord.getValue({ fieldId: 'item' });
        const fullYear = lotDate.getFullYear();
        const yearStr = fullYear.toString().substring(2);
        const month = lotDate.getMonth();
        const monthStr = (month + 1).toString().padStart(2, '0');
        const monthChar = String.fromCharCode(65 + month);

        const lineLane = (laneValuesByLine && laneValuesByLine[lineIdx]) || {};
        const laneDmtValue = lineLane.laneDmt || '';
        const laneMtmValue = lineLane.laneMtm || '';

        let lotName = '';
        for (const cfg of lotConfigs) {
            switch (cfg.config) {
                case '13':
                    lotName += cfg.text || '';
                    break;
                case '102':
                    lotName += getEntityGroupInitialLot(objRecord, cache);
                    break;
                case '4':
                    lotName += yearStr;
                    break;
                case '11':
                    lotName += monthStr;
                    break;
                case '7':
                    lotName += seqNum.toString();
                    break;
                case '117':
                    lotName += monthChar;
                    break;
                case '110':
                case '103':
                case '106':
                case '105':
                case '109':
                case '104':
                case '118':
                    lotName += getRunningNumber(cfg.config, lotContext);
                    break;
                case '120':
                case '121':
                case '122':
                case '123':
                case '124':
                case '125':
                    lotName += String(getBatchBtsCount(cfg.config, resolvedItemId, lotContext));
                    break;
                case '107':
                    lotName += laneDmtValue;
                    break;
                case '108':
                    lotName += laneMtmValue;
                    break;
                default:
                    break;
            }
        }

        return lotName || seqNum.toString();
    };

    /**
     * Update seluruh custom field (custitemnumber_*) langsung pada master record
     * inventorynumber setelah transaksi (WOC / Inventory Adjustment) tersimpan.
     *
     * @param {number|string} itemId - Internal ID Item
     * @param {Array<Object>} lotPayloads - Daftar metadata per lot
     */
    const updateInventoryNumbersMetadata = (itemId, lotPayloads) => {
        if (!itemId || !Array.isArray(lotPayloads) || lotPayloads.length === 0) {
            return;
        }

        // Deduplikasi berdasarkan lotName agar pencarian & update efisien
        const payloadByLotName = new Map();
        for (const payload of lotPayloads) {
            if (payload && payload.lotName) {
                payloadByLotName.set(String(payload.lotName), payload);
            }
        }

        if (payloadByLotName.size === 0) return;

        // Bangun filter OR untuk semua lotName pada itemId terkait (1 search per item)
        const lotNameFilters = [];
        for (const lotName of payloadByLotName.keys()) {
            if (lotNameFilters.length > 0) {
                lotNameFilters.push('OR');
            }
            lotNameFilters.push(['inventorynumber', 'is', lotName]);
        }

        const filters = [
            ['item', 'anyof', itemId],
            'AND',
            lotNameFilters
        ];

        const foundLots = new Map(); // lotName -> Array of inventorynumber internal IDs
        try {
            search.create({
                type: search.Type.INVENTORY_NUMBER,
                filters,
                columns: [
                    search.createColumn({ name: 'internalid' }),
                    search.createColumn({ name: 'inventorynumber' })
                ]
            }).run().each((result) => {
                const invNumId = result.id || result.getValue({ name: 'internalid' });
                const invNumText = result.getValue({ name: 'inventorynumber' });
                if (invNumId && invNumText) {
                    if (!foundLots.has(invNumText)) {
                        foundLots.set(invNumText, []);
                    }
                    foundLots.get(invNumText).push(invNumId);
                }
                return true;
            });
        } catch (e) {
            log.error('Error Searching Inventory Number', `Item ID: ${itemId} | Message: ${e.message}`);
            return;
        }

        for (const [lotName, payload] of payloadByLotName.entries()) {
            const invNumIds = foundLots.get(lotName);
            if (!invNumIds || invNumIds.length === 0) {
                log.debug('Inventory Number Not Found', `Item ID: ${itemId} | Lot: ${lotName}`);
                continue;
            }

            const valuesToUpdate = {};
            if (payload.manufacturedDate) {
                valuesToUpdate.custitemnumber_aln_manufactured_date = payload.manufacturedDate;
            }
            if (payload.soLinkedId) {
                valuesToUpdate.custitemnumber_abj_pdt_link_so = payload.soLinkedId;
            }
            if (payload.createdFromId) {
                valuesToUpdate.custitemnumber_abj_pdt_link_wo = payload.createdFromId;
            }
            if (payload.snPercent !== null && payload.snPercent !== undefined && payload.snPercent !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_sn_percent = payload.snPercent;
            }
            if (payload.snBalance !== null && payload.snBalance !== undefined && payload.snBalance !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_sn_balance = payload.snBalance;
            }
            if (payload.laneDmt !== null && payload.laneDmt !== undefined && payload.laneDmt !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_lane_dmt = payload.laneDmt;
            }
            if (payload.laneMtm !== null && payload.laneMtm !== undefined && payload.laneMtm !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_lane_mtm = payload.laneMtm;
            }
            if (payload.monthBts !== null && payload.monthBts !== undefined && payload.monthBts !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_month_bts = payload.monthBts;
            }
            if (payload.batchBts !== null && payload.batchBts !== undefined && payload.batchBts !== '') {
                valuesToUpdate.custitemnumber_abj_pdt_batch_bts = payload.batchBts;
            }

            if (Object.keys(valuesToUpdate).length === 0) continue;

            for (const invNumId of invNumIds) {
                try {
                    record.submitFields({
                        type: record.Type.INVENTORY_NUMBER,
                        id: invNumId,
                        values: valuesToUpdate,
                        options: {
                            enableSourcing: false,
                            ignoreMandatoryFields: true
                        }
                    });
                    log.debug(
                        'Inventory Number Updated',
                        `InvNum ID: ${invNumId} | Item: ${itemId} | Lot: ${lotName}`
                    );
                } catch (submitErr) {
                    // Fallback menggunakan record.load jika field menolak submitFields
                    try {
                        const invNumRec = record.load({
                            type: record.Type.INVENTORY_NUMBER,
                            id: invNumId,
                            isDynamic: false
                        });
                        for (const [fieldId, val] of Object.entries(valuesToUpdate)) {
                            invNumRec.setValue({ fieldId, value: val });
                        }
                        invNumRec.save({
                            enableSourcing: false,
                            ignoreMandatoryFields: true
                        });
                        log.debug(
                            'Inventory Number Updated (Fallback Load)',
                            `InvNum ID: ${invNumId} | Item: ${itemId} | Lot: ${lotName}`
                        );
                    } catch (loadErr) {
                        log.error(
                            'Error Updating Inventory Number',
                            `InvNum ID: ${invNumId} | Lot: ${lotName} | SubmitErr: ${submitErr.message} | LoadErr: ${loadErr.message}`
                        );
                    }
                }
            }
        }
    };

    // =========================================================================
    // 4. BTS SUBSIDIARY 5 LOT & INVENTORY NUMBER FUNCTIONS
    // =========================================================================
    /**
     * Menghitung nomor batch BTS secara dinamis berdasarkan mapping cfg.config:
     * - 123, 124, 125 -> Saved Search Assembly Build (AB)
     * - 120, 121, 122 -> Saved Search Work Order (WO)
     *
     * @param {string} configCode - Nilai cfg.config dari customrecord_aln_lot_format
     * @param {number|string} targetItemId - Internal ID Item yang diproses
     * @param {Object} lotContext - Context transaksi beserta cache
     * @returns {number|string} Nomor batch (count + 1) atau '' jika config tidak termasuk mapping
     */
    const getBatchBtsCount = (configCode, targetItemId, lotContext) => {
        const normalizedConfig = String(configCode || '').trim();
        const searchCategory = BATCH_BTS_CONFIG_MAP[normalizedConfig];

        if (!searchCategory || !targetItemId || !lotContext) {
            return '';
        }

        const { recordId, createdFromId, cache } = lotContext;
        const cacheKey = `${searchCategory}_${targetItemId}`;

        if (cache.batchBtsCounts[cacheKey] !== undefined) {
            return cache.batchBtsCounts[cacheKey];
        }

        let searchType = '';
        let filters = [];

        if (searchCategory === BATCH_BTS_SEARCH_TYPE.AB) {
            searchType = 'assemblybuild';
            filters = [
                ['type', 'anyof', 'Build'],
                'AND',
                ['subsidiary', 'anyof', TARGET_SUBSIDIARY],
                'AND',
                ['item', 'anyof', targetItemId]
                // Catatan: Tambahkan 'AND', ['mainline', 'is', 'T'] jika ada item sub-assembly yang juga dikonsumsi sebagai komponen BOM di Assembly Build lain
            ];

            // Exclude transaksi saat ini (dan transaksi setelahnya saat EDIT) di afterSubmit
            if (recordId) {
                filters.push('AND', ['internalidnumber', 'lessthan', recordId]);
            }
        } else if (searchCategory === BATCH_BTS_SEARCH_TYPE.WO) {
            searchType = 'workorder';
            filters = [
                ['subsidiary', 'anyof', TARGET_SUBSIDIARY],
                'AND',
                ['type', 'anyof', 'WorkOrd'],
                'AND',
                ['mainline', 'is', 'T'],
                'AND',
                ['status', 'anyof', 'WorkOrd:G', 'WorkOrd:H'],
                'AND',
                ['item', 'anyof', targetItemId]
            ];

            // Exclude WO induk saat ini karena statusnya dapat langsung menjadi WorkOrd:G (Built) sebelum afterSubmit berjalan
            if (createdFromId) {
                filters.push('AND', ['internalid', 'noneof', createdFromId]);
            }
            // Proteksi saat EDIT agar WO yang baru dibuat setelah transaksi ini tidak ikut terhitung
            if (recordId) {
                filters.push('AND', ['internalidnumber', 'lessthan', recordId]);
            }
        }

        let count = 0;
        try {
            const batchSearchObj = search.create({
                type: searchType,
                settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
                filters,
                columns: [
                    search.createColumn({
                        name: 'tranid',
                        summary: 'COUNT',
                        label: 'Document Number'
                    }),
                    search.createColumn({
                        name: 'item',
                        summary: 'GROUP',
                        label: 'Item'
                    })
                ]
            });

            batchSearchObj.run().each((result) => {
                count = parseInt(result.getValue({ name: 'tranid', summary: 'COUNT' }) || '0', 10);
                return false;
            });
        } catch (e) {
            log.error(
                'Error in getBatchBtsCount',
                `Config: ${normalizedConfig} (${searchCategory}) | Item: ${targetItemId} | Message: ${e.message}`
            );
        }

        const nextBatchCount = count + 1;
        cache.batchBtsCounts[cacheKey] = nextBatchCount;

        log.debug(
            'Batch BTS Count Resolved',
            `Config: ${normalizedConfig} (${searchCategory}) | Item: ${targetItemId} | Existing Count: ${count} | Batch Value: ${nextBatchCount}`
        );

        return nextBatchCount;
    };

    const resolveBatchBtsFromConfigs = (lotConfigs, targetItemId, lotContext) => {
        if (!Array.isArray(lotConfigs) || lotConfigs.length === 0) {
            return '';
        }

        const matchedCfg = lotConfigs.find((cfg) =>
            Boolean(cfg && BATCH_BTS_CONFIG_MAP[String(cfg.config || '').trim()])
        );

        if (!matchedCfg) {
            log.debug(
                'BTS Batch Config Not Mapped',
                `Item ID ${targetItemId} tidak memiliki cfg.config dalam daftar mapping (120-125).`
            );
            return '';
        }

        return getBatchBtsCount(matchedCfg.config, targetItemId, lotContext);
    };

    const processBtsWocLots = (objRecord, itemId, createdFromId, lotContext) => {
        const { lotDate, cache } = lotContext;
        const month = lotDate.getMonth();
        const monthCharLower = String.fromCharCode(97 + month);

        const lotConfigs = getLotFormatConfigs(itemId, cache);
        const batchBtsValue = resolveBatchBtsFromConfigs(lotConfigs, itemId, lotContext);
        const lotPayloads = [];
        const invDetail = objRecord.getSubrecord({ fieldId: 'inventorydetail' });

        if (invDetail) {
            const existingLines = invDetail.getLineCount({ sublistId: 'inventoryassignment' });

            for (let i = 0; i < existingLines; i++) {
                const seqNum = i + 1;

                // Baca input lane dari WOC inventoryassignment untuk pembentuk nomor lot & QC Inv Adj
                const laneDmtValue = invDetail.getSublistValue({
                    sublistId: 'inventoryassignment',
                    fieldId: 'custitemnumber_abj_pdt_lane_dmt',
                    line: i
                }) || '';
                const laneMtmValue = invDetail.getSublistValue({
                    sublistId: 'inventoryassignment',
                    fieldId: 'custitemnumber_abj_pdt_lane_mtm',
                    line: i
                }) || '';

                lotContext.laneValuesByLine[i] = {
                    laneDmt: laneDmtValue,
                    laneMtm: laneMtmValue
                };

                const generatedLotName = buildLotNumber(seqNum, lotConfigs, lotContext, i, itemId);

                invDetail.setSublistValue({
                    sublistId: 'inventoryassignment',
                    fieldId: 'receiptinventorynumber',
                    line: i,
                    value: generatedLotName
                });

                lotPayloads.push({
                    lotName: generatedLotName,
                    manufacturedDate: lotDate,
                    createdFromId,
                    monthBts: monthCharLower,
                    batchBts: batchBtsValue,
                    laneDmt: laneDmtValue,
                    laneMtm: laneMtmValue
                });
            }
        }

        const savedRecordId = objRecord.save({
            enableSourcing: false,
            ignoreMandatoryFields: true
        });
        log.debug(
            'Transaction Saved',
            `Record ID: ${savedRecordId} | Generated Lots: ${lotPayloads.map((p) => p.lotName).join(', ')}`
        );

        // Update seluruh custitemnumber_* pada master record inventorynumber setelah WOC tersimpan
        updateInventoryNumbersMetadata(itemId, lotPayloads);

        return savedRecordId;
    };

    // =========================================================================
    // 5. QC INVENTORY ADJUSTMENT FUNCTIONS (CREATE, COPY & EDIT)
    // =========================================================================
    const getSubsidiaryQcLocation = (subsidiaryId) => {
        if (!subsidiaryId) return null;
        try {
            const subLookup = search.lookupFields({
                type: search.Type.SUBSIDIARY,
                id: subsidiaryId,
                columns: ['custrecord_abj_qc_location_subsidiary']
            });
            return extractLookupValue(subLookup.custrecord_abj_qc_location_subsidiary);
        } catch (e) {
            log.error('Error getSubsidiaryQcLocation', `Subsidiary ${subsidiaryId}: ${e.message}`);
            return null;
        }
    };

    const getLinkedSalesOrder = (workOrderId) => {
        if (!workOrderId) return null;
        try {
            const woLookup = search.lookupFields({
                type: search.Type.WORK_ORDER,
                id: workOrderId,
                columns: ['createdfrom']
            });
            return extractLookupValue(woLookup.createdfrom);
        } catch (e) {
            log.error('Error getLinkedSalesOrder', `WO ${workOrderId}: ${e.message}`);
            return null;
        }
    };

    const deleteExistingInventoryAdjustment = (invAdjId, sourceLabel) => {
        if (!invAdjId) return;
        try {
            record.delete({
                type: record.Type.INVENTORY_ADJUSTMENT,
                id: invAdjId
            });
            log.audit('Old Inv Adj Replaced', `[${sourceLabel}] Menghapus Inventory Adjustment lama ID: ${invAdjId}`);
        } catch (e) {
            log.error('Warning Delete Old Inv Adj', `[${sourceLabel}] Inv Adj ID ${invAdjId} tidak dapat dihapus: ${e.message}`);
        }
    };

    const createQcInventoryAdjustment = ({
        sourceLabel,
        subsidiaryId,
        classId,
        departmentId,
        qcLocationId,
        createdFromId,
        soLinkedId,
        targetItemId,
        qtyArray,
        totalQty,
        pctArray = [],
        balArray = [],
        invAdjTranDate,
        lotContext
    }) => {
        const invAdjRec = record.create({
            type: record.Type.INVENTORY_ADJUSTMENT,
            isDynamic: true
        });

        // 1. Header Mapping
        invAdjRec.setValue({ fieldId: 'subsidiary', value: subsidiaryId });
        invAdjRec.setValue({ fieldId: 'trandate', value: invAdjTranDate });
        invAdjRec.setValue({ fieldId: 'adjlocation', value: qcLocationId });
        invAdjRec.setValue({ fieldId: 'account', value: ADJUSTMENT_ACCOUNT_ID });

        if (departmentId) {
            invAdjRec.setValue({ fieldId: 'department', value: departmentId });
        }
        if (classId) {
            invAdjRec.setValue({ fieldId: 'class', value: classId });
        }

        invAdjRec.setValue({
            fieldId: 'custbody_abj_pdt_adjustment_type',
            value: ADJUSTMENT_TYPE_QC
        });

        if (createdFromId) {
            invAdjRec.setValue({
                fieldId: 'custbody_abj_pdt_link_identifier',
                value: createdFromId
            });
        }

        // 2. Sublist Inventory Mapping
        invAdjRec.selectNewLine({ sublistId: 'inventory' });
        invAdjRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: targetItemId });
        invAdjRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'location', value: qcLocationId });
        invAdjRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'adjustqtyby', value: totalQty });
        invAdjRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitconversionrate', value: 1 });
        invAdjRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitcost', value: 0 });

        // 3. Subrecord Inventory Detail -> Inventory Assignment
        // Lot format diambil dari targetItemId (`item` untuk Header, `custrecord_pdt_item_result` untuk Sublist)
        const lotConfigs = getLotFormatConfigs(targetItemId, lotContext.cache);
        const invDetail = invAdjRec.getCurrentSublistSubrecord({
            sublistId: 'inventory',
            fieldId: 'inventorydetail'
        });

        const lotPayloads = [];

        for (let i = 0; i < qtyArray.length; i++) {
            const currentQty = qtyArray[i];
            if (currentQty <= 0) continue;

            const seqNum = i + 1;
            const lotName = buildLotNumber(seqNum, lotConfigs, lotContext, i, targetItemId);

            log.debug(`QC InvAdj Lot [${sourceLabel}]`, `Item ID: ${targetItemId} | Lot: ${lotName} | Qty: ${currentQty}`);

            invDetail.selectNewLine({ sublistId: 'inventoryassignment' });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'receiptinventorynumber',
                value: lotName
            });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'quantity',
                value: currentQty
            });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'inventorystatus',
                value: 1
            });

            const rawPct = pctArray[i] !== undefined ? pctArray[i] : pctArray[0];
            const cleanPct = rawPct ? String(rawPct).replace('%', '').trim() : '';
            const currentBal = balArray[i] !== undefined ? balArray[i] : balArray[0];
            const lineLane = (lotContext.laneValuesByLine && lotContext.laneValuesByLine[i]) || {};

            lotPayloads.push({
                lotName,
                manufacturedDate: lotContext.lotDate,
                soLinkedId,
                createdFromId,
                snPercent: cleanPct,
                snBalance: currentBal,
                laneDmt: lineLane.laneDmt || '',
                laneMtm: lineLane.laneMtm || ''
            });

            invDetail.commitLine({ sublistId: 'inventoryassignment' });
        }

        invAdjRec.commitLine({ sublistId: 'inventory' });

        const savedInvAdjId = invAdjRec.save({
            enableSourcing: true,
            ignoreMandatoryFields: true
        });

        // Update seluruh custitemnumber_* pada master record inventorynumber setelah Inv Adj tersimpan
        updateInventoryNumbersMetadata(targetItemId, lotPayloads);

        return savedInvAdjId;
    };

    const processQcInventoryAdjustments = ({
        objRecord,
        recordType,
        recordId,
        isEdit,
        soLinkedId,
        createdFromId,
        lotContext
    }) => {
        const subsidiaryId = objRecord.getValue({ fieldId: 'subsidiary' });
        const departmentId = objRecord.getValue({ fieldId: 'department' });
        const classId = objRecord.getValue({ fieldId: 'class' });
        const headerItemId = objRecord.getValue({ fieldId: 'item' });

        const qcLocationId = getSubsidiaryQcLocation(subsidiaryId);
        if (!qcLocationId) {
            log.error(
                'Missing QC Location',
                `Field custrecord_abj_qc_location_subsidiary kosong pada Subsidiary ID: ${subsidiaryId}.`
            );
            return;
        }

        const invAdjTranDate = new Date();
        let isSourceUpdated = false;

        // ---------------------------------------------------------------------
        // A. ACTION HEADER: custbody_abj_qty_qc_per_lot_trans
        // ---------------------------------------------------------------------
        const existingHeaderInvAdj = objRecord.getValue({
            fieldId: 'custbody_abj_pdt_link_inv_adjustment'
        });
        const headerQcQtyStr = objRecord.getValue({
            fieldId: 'custbody_abj_qty_qc_per_lot_trans'
        });

        if (headerQcQtyStr && headerItemId && (!existingHeaderInvAdj || isEdit)) {
            const headerQtyArr = parseDelimitedQuantities(headerQcQtyStr);
            const headerTotalQty = sumQuantities(headerQtyArr);

            if (headerTotalQty > 0) {
                if (isEdit && existingHeaderInvAdj) {
                    deleteExistingInventoryAdjustment(existingHeaderInvAdj, 'HEADER');
                }

                const mainPctStr = objRecord.getValue({ fieldId: 'custbody_abj_pdt_sn_main_prod_woc' }) || '';
                const mainBalStr = objRecord.getValue({ fieldId: 'custbody_pdt_sn_balance_main_prod_woc' }) || '';

                const headerInvAdjId = createQcInventoryAdjustment({
                    sourceLabel: 'HEADER',
                    subsidiaryId,
                    classId,
                    departmentId,
                    qcLocationId,
                    createdFromId,
                    soLinkedId,
                    targetItemId: headerItemId,
                    qtyArray: headerQtyArr,
                    totalQty: headerTotalQty,
                    pctArray: mainPctStr ? String(mainPctStr).split('|') : [],
                    balArray: mainBalStr ? String(mainBalStr).split('|') : [],
                    invAdjTranDate,
                    lotContext
                });

                if (headerInvAdjId) {
                    objRecord.setValue({
                        fieldId: 'custbody_abj_pdt_link_inv_adjustment',
                        value: headerInvAdjId
                    });
                    isSourceUpdated = true;
                    log.audit('Header Inv Adj Created', `WOC ID: ${recordId} -> Inv Adj ID: ${headerInvAdjId}`);
                }
            }
        }

        // ---------------------------------------------------------------------
        // B. ACTION SUBLIST: recmachcustrecord_pdt_link_wo_completion
        // ---------------------------------------------------------------------
        const lineCount = objRecord.getLineCount({ sublistId: SUBLIST_CO_PRODUCT });

        for (let i = 0; i < lineCount; i++) {
            const existingLineInvAdj = objRecord.getSublistValue({
                sublistId: SUBLIST_CO_PRODUCT,
                fieldId: 'custrecord1',
                line: i
            });
            const lineQcQtyStr = objRecord.getSublistValue({
                sublistId: SUBLIST_CO_PRODUCT,
                fieldId: 'custrecord_abj_qty_qc_per_lot',
                line: i
            });
            const itemResultId = objRecord.getSublistValue({
                sublistId: SUBLIST_CO_PRODUCT,
                fieldId: 'custrecord_pdt_item_result',
                line: i
            });

            if (!lineQcQtyStr || !itemResultId || (existingLineInvAdj && !isEdit)) {
                continue;
            }

            const lineQtyArr = parseDelimitedQuantities(lineQcQtyStr);
            const lineTotalQty = sumQuantities(lineQtyArr);

            if (lineTotalQty <= 0) {
                continue;
            }

            if (isEdit && existingLineInvAdj) {
                deleteExistingInventoryAdjustment(existingLineInvAdj, `SUBLIST_LINE_${i}`);
            }

            const snLotRaw = objRecord.getSublistValue({
                sublistId: SUBLIST_CO_PRODUCT,
                fieldId: 'custrecord_abj_pdt_sn_lot',
                line: i
            });
            const snLotVal = safeParseFloat(snLotRaw);
            const linePctArr = snLotRaw ? [String(snLotRaw)] : [];
            const lineBalArr = snLotVal > 0
                ? lineQtyArr.map((q) => ((q * snLotVal) / 100).toFixed(2))
                : [];

            const lineInvAdjId = createQcInventoryAdjustment({
                sourceLabel: `SUBLIST_LINE_${i}`,
                subsidiaryId,
                classId,
                departmentId,
                qcLocationId,
                createdFromId,
                soLinkedId,
                targetItemId: itemResultId,
                qtyArray: lineQtyArr,
                totalQty: lineTotalQty,
                pctArray: linePctArr,
                balArray: lineBalArr,
                invAdjTranDate,
                lotContext
            });

            if (lineInvAdjId) {
                objRecord.setSublistValue({
                    sublistId: SUBLIST_CO_PRODUCT,
                    fieldId: 'custrecord1',
                    line: i,
                    value: lineInvAdjId
                });
                isSourceUpdated = true;
                log.audit(
                    'Sublist Inv Adj Created',
                    `WOC ID: ${recordId} | Line: ${i} | Item Result: ${itemResultId} -> Inv Adj ID: ${lineInvAdjId}`
                );
            }
        }

        // ---------------------------------------------------------------------
        // C. SIMPAN LINK INVENTORY ADJUSTMENT KE RECORD ASAL
        // ---------------------------------------------------------------------
        if (isSourceUpdated) {
            const updatedId = objRecord.save({
                enableSourcing: false,
                ignoreMandatoryFields: true
            });
            log.audit('Source Record Updated', `Record ${recordType} ID ${updatedId} berhasil di-link ke Inv Adj.`);
        }
    };

    // =========================================================================
    // 6. USER EVENT ENTRY POINT (afterSubmit)
    // =========================================================================
    const afterSubmit = (context) => {
        if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
            return;
        }

        const newRecord = context.newRecord;
        const subsidiary = newRecord.getValue({ fieldId: 'subsidiary' });

        // Script hanya berjalan jika subsidiary = 5
        if (String(subsidiary) !== TARGET_SUBSIDIARY) return;

        const isEdit = (context.type === context.UserEventType.EDIT);
        const recordType = newRecord.type;
        const recordId = newRecord.id;

        try {
            let objRecord = record.load({
                type: recordType,
                id: recordId,
                isDynamic: false
            });

            const itemId = objRecord.getValue({ fieldId: 'item' });
            const createdFromId = objRecord.getValue({ fieldId: 'createdfrom' });

            if (!itemId) return;

            const soLinkedId = getLinkedSalesOrder(createdFromId);
            const lotContext = createLotContext(objRecord, recordId);

            // 1. Proses Lot BTS pada WOC Utama & Update Inventory Number
            const savedRecordId = processBtsWocLots(objRecord, itemId, createdFromId, lotContext);

            // 2. Reload fresh record setelah save WOC agar bebas RCRD_HAS_BEEN_CHANGED
            if (savedRecordId) {
                objRecord = record.load({
                    type: recordType,
                    id: savedRecordId,
                    isDynamic: false
                });
                lotContext.objRecord = objRecord;

                // 3. Buat / Replace QC Inventory Adjustment (Header & Co-Product Sublist)
                processQcInventoryAdjustments({
                    objRecord,
                    recordType,
                    recordId: savedRecordId,
                    isEdit,
                    soLinkedId,
                    createdFromId,
                    lotContext
                });

                // 4. Trigger Map/Reduce BTS setelah seluruh update record WOC selesai
                const mrTask = task.create({
                    taskType: task.TaskType.MAP_REDUCE,
                    scriptId: 'customscript_abj_mr_woc_bts',
                    params: {
                        custscript_abj_woc_btc_id: savedRecordId
                    }
                });

                const mrTaskId = mrTask.submit();
                log.audit('Map/Reduce Triggered', `Berhasil memanggil MR script untuk WOC ID: ${savedRecordId}. Task ID: ${mrTaskId}`);
            }

        } catch (error) {
            log.error({
                title: 'Error in afterSubmit',
                details: `Message: ${error.message} | Stack: ${error.stack}`
            });
        }
    };

    return {
        afterSubmit
    };
});