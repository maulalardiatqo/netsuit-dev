/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @NModuleScope SameAccount
 * @author NetSuite Developer
 * @description Map/Reduce sinkron dengan UE: Memproses WOC, mencari Co-Product, dan membuat Inventory Adjustment (IA) beserta pembentukan nama Lot yang sesuai.
 */
define(['N/record', 'N/search', 'N/runtime', 'N/log'],
    (record, search, runtime, log) => {

    // =========================================================================
    // 1. CONSTANTS & CONFIGURATION
    // =========================================================================
    const SUBLIST_CO_PRODUCT = 'recmachcustrecord_pdt_link_wo_completion';
    const TARGET_SUBSIDIARY = '5';
    const IA_CUSTOM_FORM_ID = 109;
    const IA_ADJUSTMENT_TYPE = 4;
    const IA_ACCOUNT_ID = 156;
    const IA_INVENTORY_STATUS = 2;
    const DEFAULT_DEPARTMENT_ID = 16;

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
    // 2. GENERAL HELPERS
    // =========================================================================
    const safeParseFloat = (val) => {
        if (val === null || val === undefined || val === '') return 0;
        return parseFloat(String(val).replace(/,/g, '').trim()) || 0;
    };

    const extractLookupValue = (fieldVal) => {
        if (Array.isArray(fieldVal)) {
            return fieldVal.length > 0 ? fieldVal[0].value : null;
        }
        return fieldVal || null;
    };

    // =========================================================================
    // 3. MAP/REDUCE ENTRY POINTS
    // =========================================================================

    /**
     * TAHAP 1: Get Input Data
     */
    const getInputData = () => {
        try {
            const currentScript = runtime.getCurrentScript();
            const wocId = currentScript.getParameter({ name: 'custscript_abj_woc_btc_id' });
            log.debug('wocId', wocId);

            if (!wocId) {
                log.error('Missing Parameter', 'Work Order Completion ID is missing.');
                return [];
            }

            const wocRecord = record.load({
                type: record.Type.WORK_ORDER_COMPLETION,
                id: wocId
            });

            const originalWoId = wocRecord.getValue({ fieldId: 'createdfrom' });
            const assemblyItemId = wocRecord.getValue({ fieldId: 'item' });

            const coProducts = getCoProducts(assemblyItemId);

            const wocHeaderInfo = {
                subsidiary: wocRecord.getValue({ fieldId: 'subsidiary' }),
                class: wocRecord.getValue({ fieldId: 'class' }),
                location: wocRecord.getValue({ fieldId: 'location' }),
                department: wocRecord.getValue({ fieldId: 'department' }) || DEFAULT_DEPARTMENT_ID,
                trandate: wocRecord.getValue({ fieldId: 'trandate' }),
                postingperiod: wocRecord.getValue({ fieldId: 'postingperiod' })
            };

            const wocSublistData = getWocSublistData(wocRecord);
            const mapData = categorizeProcessData(coProducts, wocSublistData, wocId, originalWoId, wocHeaderInfo);

            log.debug('GetInputData Result', `Total IA to process: ${mapData.length}`);
            return mapData;

        } catch (error) {
            log.error('Error in getInputData', error);
            return [];
        }
    };

    /**
     * TAHAP 2: Map
     * Hanya memproses tipe 'IA' (Inventory Adjustment)
     */
    const map = (mapContext) => {
        let itemLabel = 'Unknown';
        try {
            const data = JSON.parse(mapContext.value);
            itemLabel = data.item || 'Unknown';

            // Script ini DIBATASI hanya untuk tipe IA
            if (data.processType !== 'IA') {
                return;
            }

            log.debug('Processing Inventory Adjustment in Map', data);

            const createdTransactionId = createInvAdjustment(data);
            log.audit('Inventory Adjustment Created', `IA ID: ${createdTransactionId} for Item: ${data.item}`);

            if (createdTransactionId) {
                mapContext.write({
                    key: data.wocId,
                    value: JSON.stringify({
                        lineIndex: data.lineIndex,
                        createdTxId: createdTransactionId
                    })
                });
            }

        } catch (error) {
            log.error(`Error in map for item ${itemLabel}`, error);
        }
    };

    /**
     * TAHAP 3: Reduce
     * Menautkan hasil IA kembali ke WOC sublist
     */
    const reduce = (reduceContext) => {
        try {
            const wocId = reduceContext.key;
            const linkResults = reduceContext.values.map((val) => JSON.parse(val));

            log.debug(`Updating Link for WOC ID: ${wocId}`, linkResults);

            const wocRec = record.load({
                type: record.Type.WORK_ORDER_COMPLETION,
                id: wocId,
                isDynamic: false
            });

            let isUpdated = false;

            linkResults.forEach((res) => {
                if (res.createdTxId && res.lineIndex !== undefined) {
                    wocRec.setSublistValue({
                        sublistId: SUBLIST_CO_PRODUCT,
                        fieldId: 'custrecord_pdt_link_transaction',
                        line: res.lineIndex,
                        value: res.createdTxId
                    });
                    isUpdated = true;
                }
            });

            if (isUpdated) {
                wocRec.save({
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                });
                log.audit('Success Link Transaction', `WOC Sublist updated for WOC ID: ${wocId}`);
            }

        } catch (error) {
            log.error('Error in reduce', error);
        }
    };

    /**
     * TAHAP 4: Summarize
     */
    const summarize = (summaryContext) => {
        if (summaryContext.inputSummary && summaryContext.inputSummary.error) {
            log.error('Input Error', summaryContext.inputSummary.error);
        }

        summaryContext.mapSummary.errors.iterator().each((key, error) => {
            log.error(`Map Error [Key: ${key}]`, error);
            return true;
        });

        summaryContext.reduceSummary.errors.iterator().each((key, error) => {
            log.error(`Reduce Error [Key: ${key}]`, error);
            return true;
        });

        log.audit(
            'Map/Reduce Script Completed',
            `Total Seconds: ${summaryContext.seconds} | Usage: ${summaryContext.usage}`
        );
    };

    // =========================================================================
    // 4. DATA EXTRACTION & CATEGORIZATION HELPERS
    // =========================================================================
    const getWocSublistData = (wocRecord) => {
        const sublistData = [];
        const lineCount = wocRecord.getLineCount({ sublistId: SUBLIST_CO_PRODUCT });

        for (let i = 0; i < lineCount; i++) {
            sublistData.push({
                lineIndex: i,
                item: wocRecord.getSublistValue({
                    sublistId: SUBLIST_CO_PRODUCT,
                    fieldId: 'custrecord_pdt_item_result',
                    line: i
                }),
                prosent: wocRecord.getSublistValue({
                    sublistId: SUBLIST_CO_PRODUCT,
                    fieldId: 'custrecord_abj_pdt_actual_percent_prorat',
                    line: i
                }),
                qtyResult: wocRecord.getSublistValue({
                    sublistId: SUBLIST_CO_PRODUCT,
                    fieldId: 'custrecord_pdt_qty_result',
                    line: i
                })
            });
        }
        return sublistData;
    };

    const categorizeProcessData = (coProducts, wocSublistData, wocId, originalWoId, headerInfo) => {
        const finalData = [];

        wocSublistData.forEach((sub) => {
            if (!sub.item) return;

            const strProsent = sub.prosent ? sub.prosent.toString().replace('%', '').trim() : '0';
            const parsedProsent = safeParseFloat(strProsent);
            const parsedQtyResult = safeParseFloat(sub.qtyResult);

            // Hanya memproses baris dengan prosent kosong/0 TETAPI memiliki qtyResult > 0
            if ((isNaN(parsedProsent) || parsedProsent === 0) && parsedQtyResult > 0) {
                finalData.push({
                    processType: 'IA',
                    wocId,
                    originalWoId,
                    lineIndex: sub.lineIndex,
                    item: sub.item,
                    qtyResult: parsedQtyResult,
                    headerInfo
                });
            }
        });

        return finalData;
    };

    const getCoProducts = (assemblyItemId) => {
        const coProducts = [];
        if (!assemblyItemId) return coProducts;

        const customSearch = search.create({
            type: 'customrecord_abj_pdt_config_co_product',
            filters: [
                ['custrecord_abj_pdt_assembly_item_link', 'anyof', assemblyItemId],
                'AND',
                ['custrecord_abj_pdt_material_cost_factor', 'greaterthan', '0']
            ],
            columns: [
                search.createColumn({ name: 'custrecord_abj_pdt_co_product', label: 'Co-Product' })
            ]
        });

        customSearch.run().each((result) => {
            coProducts.push(result.getValue({ name: 'custrecord_abj_pdt_co_product' }));
            return true;
        });

        return coProducts;
    };

    // =========================================================================
    // 5. LOT NUMBER & BTS BATCH COUNT HELPERS (SINKRON DENGAN UE)
    // =========================================================================

    /**
     * Menghitung nomor batch BTS secara dinamis berdasarkan mapping cfg.config:
     * - 123, 124, 125 -> Saved Search Assembly Build (AB)
     * - 120, 121, 122 -> Saved Search Work Order (WO)
     *
     * @param {string} configCode - Nilai cfg.config dari customrecord_aln_lot_format
     * @param {number|string} targetItemId - Internal ID Item yang diproses
     * @param {Object} batchContext - Berisi wocId, originalWoId, dan cache
     * @returns {number|string} Nomor batch (count + 1) atau '' jika tidak termasuk mapping
     */
    const getBatchBtsCount = (configCode, targetItemId, batchContext = {}) => {
        const normalizedConfig = String(configCode || '').trim();
        const searchCategory = BATCH_BTS_CONFIG_MAP[normalizedConfig];

        if (!searchCategory || !targetItemId) {
            return '';
        }

        const { wocId, originalWoId, cache = {} } = batchContext;
        const parsedWocId = wocId ? Number(wocId) : null;
        const cacheKey = `${searchCategory}_${targetItemId}`;

        if (cache[cacheKey] !== undefined) {
            return cache[cacheKey];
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
            ];

            if (parsedWocId) {
                filters.push('AND', ['internalidnumber', 'lessthan', parsedWocId]);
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

            if (originalWoId) {
                filters.push('AND', ['internalid', 'noneof', originalWoId]);
            }
            if (parsedWocId) {
                filters.push('AND', ['internalidnumber', 'lessthan', parsedWocId]);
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
        cache[cacheKey] = nextBatchCount;

        log.debug(
            'MR Batch BTS Count Resolved',
            `Config: ${normalizedConfig} (${searchCategory}) | Item: ${targetItemId} | Existing Count: ${count} | Batch Value: ${nextBatchCount}`
        );

        return nextBatchCount;
    };

    const getLotContext = (objRecord, itemId, options = {}) => {
        const { wocId = null, originalWoId = null, headerInfo = {} } = options;

        let lotFormatId = null;
        try {
            const itemLookup = search.lookupFields({
                type: search.Type.ITEM,
                id: itemId,
                columns: ['custitem_aln_2_number_format', 'class']
            });
            lotFormatId = extractLookupValue(itemLookup.custitem_aln_2_number_format);
        } catch (e) {
            log.error('Error lookup item lot format', `Item ${itemId}: ${e.message}`);
        }

        const itemClassId = objRecord.getValue({ fieldId: 'class' }) || headerInfo.class || '';
        const lotConfigs = [];
        let classInitialLot = '';

        if (lotFormatId) {
            try {
                const lotRec = record.load({
                    type: 'customrecord_aln_lot_format',
                    id: lotFormatId
                });
                const lines = lotRec.getLineCount({ sublistId: 'recmachcustrecord_aln_lot_format' });

                for (let i = 0; i < lines; i++) {
                    lotConfigs.push({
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
                lotConfigs.sort((a, b) => a.sno - b.sno);

                const needsClass = lotConfigs.some((c) => c.config === '102');
                if (needsClass && itemClassId) {
                    const classLookup = search.lookupFields({
                        type: search.Type.CLASSIFICATION,
                        id: itemClassId,
                        columns: ['custrecord_abj_pdt_initial_lot']
                    });
                    classInitialLot = extractLookupValue(classLookup.custrecord_abj_pdt_initial_lot) || '';
                }
            } catch (e) {
                log.error('Error loading customrecord_aln_lot_format', `ID ${lotFormatId}: ${e.message}`);
            }
        }

        const tranDateVal = objRecord.getValue({ fieldId: 'trandate' }) || headerInfo.trandate;
        const tranDate = !tranDateVal
            ? new Date()
            : (typeof tranDateVal === 'string' || tranDateVal instanceof String)
                ? new Date(tranDateVal)
                : tranDateVal;

        const fullYear = tranDate.getFullYear();
        const yearStr = fullYear.toString().substring(2);
        const month = tranDate.getMonth();
        const monthStr = (month + 1).toString().padStart(2, '0');
        const monthChar = String.fromCharCode(65 + month);

        const postingPeriod = objRecord.getValue({ fieldId: 'postingperiod' }) || headerInfo.postingperiod;
        const runningNumbers = {};

        if (postingPeriod) {
            const getCount = (filters) => {
                let count = 0;
                search.create({
                    type: 'transaction',
                    settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
                    filters,
                    columns: [search.createColumn({ name: 'tranid', summary: 'COUNT' })]
                }).run().each((res) => {
                    count = parseInt(res.getValue({ name: 'tranid', summary: 'COUNT' }) || '0', 10);
                    return false;
                });
                return (count + 1).toString();
            };

            const runningRuleMap = {
                '110': [
                    ['type', 'anyof', 'WorkOrd'], 'AND',
                    ['subsidiary', 'anyof', '5'], 'AND',
                    ['postingperiod', 'abs', postingPeriod], 'AND',
                    ['mainline', 'is', 'T']
                ],
                '103': [
                    ['type', 'anyof', 'WorkOrd'], 'AND',
                    ['subsidiary', 'anyof', '2'], 'AND',
                    ['manufacturingrouting', 'anyof', '8', '7'], 'AND',
                    ['postingperiod', 'abs', postingPeriod], 'AND',
                    ['mainline', 'is', 'T']
                ],
                '106': [
                    ['type', 'anyof', 'WorkOrd'], 'AND',
                    ['subsidiary', 'anyof', '4'], 'AND',
                    ['postingperiod', 'abs', postingPeriod], 'AND',
                    ['mainline', 'is', 'T']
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

            for (const [code, ruleFilters] of Object.entries(runningRuleMap)) {
                if (lotConfigs.some((c) => c.config === code)) {
                    runningNumbers[code] = getCount(ruleFilters);
                }
            }
        }

        // Hitung Batch BTS berdasarkan mapping cfg.config (120-125)
        const batchBtsCounts = {};
        const batchCategoryCache = {};
        for (const cfg of lotConfigs) {
            if (BATCH_BTS_CONFIG_MAP[cfg.config] && batchBtsCounts[cfg.config] === undefined) {
                batchBtsCounts[cfg.config] = getBatchBtsCount(cfg.config, itemId, {
                    wocId,
                    originalWoId,
                    cache: batchCategoryCache
                });
            }
        }

        return {
            lotFormatId,
            lotConfigs,
            classInitialLot,
            yearStr,
            monthStr,
            monthChar,
            runningNumbers,
            batchBtsCounts
        };
    };

    const buildLotName = (ctx, seqNum) => {
        if (!ctx.lotFormatId || !ctx.lotConfigs || ctx.lotConfigs.length === 0) {
            return seqNum.toString();
        }

        let lotName = '';
        for (const cfg of ctx.lotConfigs) {
            switch (cfg.config) {
                case '13':
                    lotName += cfg.text || '';
                    break;
                case '102':
                    lotName += ctx.classInitialLot;
                    break;
                case '4':
                    lotName += ctx.yearStr;
                    break;
                case '11':
                    lotName += ctx.monthStr;
                    break;
                case '7':
                    lotName += seqNum.toString();
                    break;
                case '117':
                    lotName += ctx.monthChar;
                    break;
                case '110':
                case '103':
                case '106':
                case '105':
                case '109':
                case '104':
                case '118':
                    lotName += ctx.runningNumbers[cfg.config] || '';
                    break;
                case '120':
                case '121':
                case '122':
                case '123':
                case '124':
                case '125':
                    lotName += String(ctx.batchBtsCounts[cfg.config] || '');
                    break;
                default:
                    break;
            }
        }

        return lotName || seqNum.toString();
    };

    // =========================================================================
    // 6. INVENTORY ADJUSTMENT CREATION
    // =========================================================================
    const createInvAdjustment = (data) => {
        const { wocId, originalWoId, item, qtyResult, headerInfo } = data;

        const iaRec = record.create({
            type: record.Type.INVENTORY_ADJUSTMENT,
            isDynamic: true
        });

        iaRec.setValue({ fieldId: 'customform', value: IA_CUSTOM_FORM_ID });
        iaRec.setValue({ fieldId: 'subsidiary', value: headerInfo.subsidiary });
        if (headerInfo.class) {
            iaRec.setValue({ fieldId: 'class', value: headerInfo.class });
        }
        iaRec.setValue({ fieldId: 'adjlocation', value: headerInfo.location });
        iaRec.setValue({ fieldId: 'department', value: headerInfo.department });

        if (headerInfo.trandate) {
            iaRec.setValue({ fieldId: 'trandate', value: new Date(headerInfo.trandate) });
        }

        iaRec.setValue({ fieldId: 'custbody_abj_pdt_adjustment_type', value: IA_ADJUSTMENT_TYPE });
        iaRec.setValue({ fieldId: 'account', value: IA_ACCOUNT_ID });
        if (originalWoId) {
            iaRec.setValue({ fieldId: 'custbody_abj_pdt_link_identifier', value: originalWoId });
        }

        // Dapatkan nama Lot yang sesuai berdasarkan konfigurasi item & konteks WOC
        const ctx = getLotContext(iaRec, item, { wocId, originalWoId, headerInfo });
        const formattedLotNumber = buildLotName(ctx, 1);

        // Tambahkan baris di sublist Inventory
        iaRec.selectNewLine({ sublistId: 'inventory' });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: item });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'location', value: headerInfo.location });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'adjustqtyby', value: qtyResult });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitcost', value: 0 });

        try {
            iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitconversionrate', value: 1 });
        } catch (e) {
            // Abaikan jika field unitconversionrate read-only pada unit dasar
        }

        try {
            // Konfigurasi Lot Number pada Inventory Detail
            const invDetail = iaRec.getCurrentSublistSubrecord({
                sublistId: 'inventory',
                fieldId: 'inventorydetail'
            });
            invDetail.selectNewLine({ sublistId: 'inventoryassignment' });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'receiptinventorynumber',
                value: formattedLotNumber
            });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'quantity',
                value: qtyResult
            });
            invDetail.setCurrentSublistValue({
                sublistId: 'inventoryassignment',
                fieldId: 'inventorystatus',
                value: IA_INVENTORY_STATUS
            });
            invDetail.commitLine({ sublistId: 'inventoryassignment' });
        } catch (e) {
            log.error('Error setting Inventory Detail on IA', `Item: ${item} | Lot: ${formattedLotNumber} | Error: ${e.message}`);
        }

        iaRec.commitLine({ sublistId: 'inventory' });

        return iaRec.save({
            enableSourcing: true,
            ignoreMandatoryFields: true
        });
    };

    return {
        getInputData,
        map,
        reduce,
        summarize
    };
});