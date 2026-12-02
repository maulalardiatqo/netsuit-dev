/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @author NetSuite Developer
 * @description Map/Reduce sinkron dengan UE: Memproses WOC, mencari Co-Product, dan membuat Inventory Adjustment (IA) beserta pembentukan nama Lot yang sesuai.
 */
define(['N/record', 'N/search', 'N/runtime', 'N/log'], 
    (record, search, runtime, log) => {

    /**
     * Helper untuk mem-parsing float dengan aman
     */
    const safeParseFloat = (val) => {
        if (!val) return 0;
        return parseFloat(String(val).replace(/,/g, '')) || 0;
    };

    /**
     * TAHAP 1: Get Input Data
     */
    const getInputData = (inputContext) => {
        try {
            const currentScript = runtime.getCurrentScript();
            const wocId = currentScript.getParameter({ name: 'custscript_abj_woc_btc_id' });
            log.debug('wocId', wocId)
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
                subsidiary: wocRecord.getValue('subsidiary'),
                class: wocRecord.getValue('class'),
                location: wocRecord.getValue('location'),
                department: wocRecord.getValue('department') || 16,
                trandate: wocRecord.getValue('trandate')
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
        try {
            const data = JSON.parse(mapContext.value);
            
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
            log.error(`Error in map for item ${JSON.parse(mapContext.value).item}`, error);
        }
    };

    /**
     * TAHAP 3: Reduce
     * Menautkan hasil IA kembali ke WOC sublist
     */
    const reduce = (reduceContext) => {
        try {
            const wocId = reduceContext.key;
            const linkResults = reduceContext.values.map(val => JSON.parse(val));
            
            log.debug(`Updating Link for WOC ID: ${wocId}`, linkResults);

            const wocRec = record.load({
                type: record.Type.WORK_ORDER_COMPLETION,
                id: wocId,
                isDynamic: false 
            });

            let isUpdated = false;

            linkResults.forEach(res => {
                if (res.createdTxId && res.lineIndex !== undefined) {
                    wocRec.setSublistValue({
                        sublistId: 'recmachcustrecord_pdt_link_wo_completion',
                        fieldId: 'custrecord_pdt_link_transaction',
                        line: res.lineIndex,
                        value: res.createdTxId
                    });
                    isUpdated = true;
                }
            });

            if (isUpdated) {
                wocRec.save();
                log.audit('Success Link Transaction', `WOC Sublist updated for WOC ID: ${wocId}`);
            }

        } catch (error) {
            log.error('Error in reduce', error);
        }
    };

    const summarize = (summaryContext) => {
        log.audit('Map/Reduce Script Completed', `Total Seconds: ${summaryContext.seconds}`);
    };

    // =========================================================================================
    // HELPER FUNCTIONS 
    // =========================================================================================

    const getWocSublistData = (wocRecord) => {
        const sublistData = [];
        const lineCount = wocRecord.getLineCount({ sublistId: 'recmachcustrecord_pdt_link_wo_completion' });
        
        for (let i = 0; i < lineCount; i++) {
            sublistData.push({
                lineIndex: i, 
                item: wocRecord.getSublistValue({ sublistId: 'recmachcustrecord_pdt_link_wo_completion', fieldId: 'custrecord_pdt_item_result', line: i }),
                prosent: wocRecord.getSublistValue({ sublistId: 'recmachcustrecord_pdt_link_wo_completion', fieldId: 'custrecord_abj_pdt_actual_percent_prorat', line: i }),
                qtyResult: wocRecord.getSublistValue({ sublistId: 'recmachcustrecord_pdt_link_wo_completion', fieldId: 'custrecord_pdt_qty_result', line: i }) 
            });
        }
        return sublistData;
    };

    const categorizeProcessData = (coProducts, wocSublistData, wocId, originalWoId, headerInfo) => {
        const finalData = [];
        
        wocSublistData.forEach(sub => {
            if (!sub.item) return;

            const strProsent = sub.prosent ? sub.prosent.toString().replace('%', '').trim() : "0";
            const parsedProsent = safeParseFloat(strProsent);
            const parsedQtyResult = safeParseFloat(sub.qtyResult);

            // Kita HANYA mencari baris dengan prosent kosong/0 TETAPI ada qtyResult-nya
            if ((isNaN(parsedProsent) || parsedProsent === 0) && parsedQtyResult > 0) {
                finalData.push({
                    processType: 'IA',
                    wocId: wocId,
                    originalWoId: originalWoId,
                    lineIndex: sub.lineIndex,
                    item: sub.item,
                    qtyResult: parsedQtyResult, 
                    headerInfo: headerInfo
                });
            }
        });

        return finalData;
    };

    const getCoProducts = (assemblyItemId) => {
        const coProducts = [];
        const customSearch = search.create({
            type: "customrecord_abj_pdt_config_co_product",
            filters: [
                ["custrecord_abj_pdt_assembly_item_link", "anyof", assemblyItemId], 
                "AND", 
                ["custrecord_abj_pdt_material_cost_factor", "greaterthan", "0"]
            ],
            columns: [ search.createColumn({name: "custrecord_abj_pdt_co_product", label: "Co-Product"}) ]
        });

        customSearch.run().each(result => {
            coProducts.push(result.getValue('custrecord_abj_pdt_co_product'));
            return true;
        });
        return coProducts;
    };

    // --- LOT CONTEXT HELPERS ---

    const getLotContext = (objRecord, itemId) => {
        let itemLookup = search.lookupFields({
            type: search.Type.ITEM, id: itemId, columns: ['custitem_aln_2_number_format', 'class']
        });
        let lotFormatId = itemLookup.custitem_aln_2_number_format.length > 0 ? itemLookup.custitem_aln_2_number_format[0].value : null;
        let itemClassId = objRecord.getValue('class') || '';

        let lotConfigs = [];
        let classInitialLot = "";

        if (lotFormatId) {
            let lotRec = record.load({ type: 'customrecord_aln_lot_format', id: lotFormatId });
            let lines = lotRec.getLineCount({ sublistId: 'recmachcustrecord_aln_lot_format' });
            
            for (let i = 0; i < lines; i++) {
                lotConfigs.push({
                    sno: Number(lotRec.getSublistValue({ sublistId: 'recmachcustrecord_aln_lot_format', fieldId: 'custrecord_aln_sno', line: i }) || 0),
                    config: lotRec.getSublistValue({ sublistId: 'recmachcustrecord_aln_lot_format', fieldId: 'custrecord_aln_config', line: i }),
                    text: lotRec.getSublistValue({ sublistId: 'recmachcustrecord_aln_lot_format', fieldId: 'custrecord_aln_text', line: i })
                });
            }
            lotConfigs.sort((a, b) => a.sno - b.sno);

            let needsClass = lotConfigs.some(c => c.config == '102');
            if (needsClass && itemClassId) {
                let classLookup = search.lookupFields({ type: search.Type.CLASSIFICATION, id: itemClassId, columns: ['custrecord_abj_pdt_initial_lot'] });
                classInitialLot = classLookup.custrecord_abj_pdt_initial_lot || "";
            }
        }

        let tranDateVal = objRecord.getValue({ fieldId: 'trandate' });
        let tranDate = (!tranDateVal) ? new Date() : (typeof tranDateVal === 'string' ? new Date(tranDateVal) : tranDateVal);
        
        let fullYear = tranDate.getFullYear();
        let yearStr = fullYear.toString().substring(2); 
        let month = tranDate.getMonth();
        let monthStr = (month + 1).toString().padStart(2, '0'); 
        let monthChar = String.fromCharCode(65 + month); 
        
        let postingPeriod = objRecord.getValue({ fieldId: 'postingperiod' });

        let runNumber110 = "", runNumber103 = "", runNumber106 = "", runNumber105 = "", runNumber109 = "", runNumber104 = "", runNumber118 = "";

        if (postingPeriod) {
            const getCount = (filters) => {
                let count = 0;
                search.create({
                    type: "transaction",
                    settings: [{ name: "consolidationtype", value: "ACCTTYPE" }],
                    filters: filters,
                    columns: [search.createColumn({ name: "tranid", summary: "COUNT" })]
                }).run().each(res => {
                    count = parseInt(res.getValue({ name: "tranid", summary: "COUNT" }) || 0, 10);
                    return false;
                });
                return (count + 1).toString();
            };

            if (lotConfigs.some(c => c.config == '110')) runNumber110 = getCount([["type", "anyof", "WorkOrd"], "AND", ["subsidiary", "anyof", "5"], "AND", ["postingperiod", "abs", postingPeriod], "AND", ["mainline", "is", "T"]]);
            if (lotConfigs.some(c => c.config == '103')) runNumber103 = getCount([["type", "anyof", "WorkOrd"], "AND", ["subsidiary", "anyof", "2"], "AND", ["manufacturingrouting", "anyof", "8", "7"], "AND", ["postingperiod", "abs", postingPeriod], "AND", ["mainline", "is", "T"]]);
            if (lotConfigs.some(c => c.config == '106')) runNumber106 = getCount([["type", "anyof", "WorkOrd"], "AND", ["subsidiary", "anyof", "4"], "AND", ["postingperiod", "abs", postingPeriod], "AND", ["mainline", "is", "T"]]);
            if (lotConfigs.some(c => c.config == '105')) runNumber105 = getCount([["subsidiary", "anyof", "2"], "AND", ["manufacturingrouting", "anyof", "129", "130"], "AND", ["postingperiod", "abs", postingPeriod]]);
            if (lotConfigs.some(c => c.config == '109')) runNumber109 = getCount([["subsidiary", "anyof", "2"], "AND", ["manufacturingrouting", "anyof", "126", "127"], "AND", ["postingperiod", "abs", postingPeriod]]);
            if (lotConfigs.some(c => c.config == '104')) runNumber104 = getCount([["subsidiary", "anyof", "2"], "AND", ["manufacturingrouting", "anyof", "125"], "AND", ["postingperiod", "abs", postingPeriod]]);
            if (lotConfigs.some(c => c.config == '118')) runNumber118 = getCount([["type", "anyof", "WorkOrd"], "AND", ["subsidiary", "anyof", "2"], "AND", ["manufacturingrouting", "anyof", "128"], "AND", ["postingperiod", "abs", postingPeriod]]);
        }

        return {
            lotFormatId, lotConfigs, classInitialLot, yearStr, monthStr, monthChar,
            runNumber110, runNumber103, runNumber106, runNumber105, runNumber109, runNumber104, runNumber118
        };
    };

    const buildLotName = (ctx, seqNum) => {
        if (!ctx.lotFormatId) return seqNum.toString();
        let lotName = "";
        ctx.lotConfigs.forEach(cfg => {
            if (cfg.config == '13') lotName += (cfg.text || '');
            else if (cfg.config == '102') lotName += ctx.classInitialLot;
            else if (cfg.config == '4') lotName += ctx.yearStr;
            else if (cfg.config == '11') lotName += ctx.monthStr;
            else if (cfg.config == '7') lotName += seqNum.toString();
            else if (cfg.config == '117') lotName += ctx.monthChar;
            else if (cfg.config == '110') lotName += ctx.runNumber110;
            else if (cfg.config == '103') lotName += ctx.runNumber103;
            else if (cfg.config == '106') lotName += ctx.runNumber106;
            else if (cfg.config == '105') lotName += ctx.runNumber105;
            else if (cfg.config == '109') lotName += ctx.runNumber109;
            else if (cfg.config == '104') lotName += ctx.runNumber104;
            else if (cfg.config == '118') lotName += ctx.runNumber118;
        });
        return lotName;
    };

    // --- MAIN ACTION ---

    const createInvAdjustment = (data) => {
        const { originalWoId, item, qtyResult, headerInfo } = data;

        const iaRec = record.create({
            type: record.Type.INVENTORY_ADJUSTMENT,
            isDynamic: true
        });

        iaRec.setValue({ fieldId: 'customform', value: 109 });
        iaRec.setValue({ fieldId: 'subsidiary', value: headerInfo.subsidiary });
        if (headerInfo.class) {
            iaRec.setValue({ fieldId: 'class', value: headerInfo.class });
        }
        iaRec.setValue({ fieldId: 'adjlocation', value: headerInfo.location });
        iaRec.setValue({ fieldId: 'department', value: headerInfo.department });
        
        if (headerInfo.trandate) {
            iaRec.setValue({ fieldId: 'trandate', value: new Date(headerInfo.trandate) });
        }
        
        iaRec.setValue({ fieldId: 'custbody_abj_pdt_adjustment_type', value: 4 });
        iaRec.setValue({ fieldId: 'account', value: 156 });
        iaRec.setValue({ fieldId: 'custbody_abj_pdt_link_identifier', value: originalWoId });

        // Dapatkan nama Lot yang sesuai
        let ctx = getLotContext(iaRec, item);
        const formattedLotNumber = buildLotName(ctx, 1);

        // Tambahkan baris di sublist Inventory
        iaRec.selectNewLine({ sublistId: 'inventory' });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: item });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'location', value: headerInfo.location });
        
        // Memakai qtyResult (positif menambah inventory)
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'adjustqtyby', value: qtyResult });
        iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitcost', value: 0 });
        
        try {
            iaRec.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'unitconversionrate', value: 1 });
        } catch (e) { }

        try {
            // Konfigurasi Lot Number pada Inventory Detail
            const invDetail = iaRec.getCurrentSublistSubrecord({ sublistId: 'inventory', fieldId: 'inventorydetail' });
            invDetail.selectNewLine({ sublistId: 'inventoryassignment' });
            
            // Masukkan Lot yang sudah di-generate ke field text
            invDetail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'receiptinventorynumber', value: formattedLotNumber });
            invDetail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'quantity', value: qtyResult });
            invDetail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'inventorystatus', value: 2 });
            
            invDetail.commitLine({ sublistId: 'inventoryassignment' });
        } catch (e) {
            log.error('Error setting Inventory Detail on IA', e.message);
        }

        iaRec.commitLine({ sublistId: 'inventory' });

        return iaRec.save({
            enableSourcing: true,
            ignoreMandatoryFields: true
        });
    };

    return {
        getInputData: getInputData,
        map: map,
        reduce: reduce,
        summarize: summarize
    };
});