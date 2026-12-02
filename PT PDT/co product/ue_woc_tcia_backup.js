/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(['N/record', 'N/search', 'N/log'], (record, search, log) => {

    const SUBLIST_OPERATION = 'operation';

    /**
     * Helper untuk mem-parsing float dan menghilangkan koma separator
     */
    const safeParseFloat = (val) => {
        if (!val) return 0;
        return parseFloat(String(val).replace(/,/g, '')) || 0;
    };

    /**
     * Fungsi utama untuk men-set Inventory Detail
     * DIBUAT RETURN OBJECT (Map) untuk Lot Name -> Net Weight
     */
    const setLotAndInventoryDetail = (objRecord, qtyArr, weightArr) => {
        let lotWeightMap = {}; // Menampung hasil Mapping Lot => Weight

        try {
            let itemId = objRecord.getValue({ fieldId: 'item' });
            if (!itemId) return lotWeightMap;

            let postingPeriod = objRecord.getValue({ fieldId: 'postingperiod' });
            let tranDateVal = objRecord.getValue({ fieldId: 'trandate' });
            let tranDate = (!tranDateVal) ? new Date() : (typeof tranDateVal === 'string' || tranDateVal instanceof String) ? new Date(tranDateVal) : tranDateVal;
            
            let fullYear = tranDate.getFullYear();
            let yearStr = fullYear.toString().substring(2); 
            let month = tranDate.getMonth();
            let monthStr = (month + 1).toString().padStart(2, '0'); 
            let monthChar = String.fromCharCode(65 + month);

            // --- LOOKUP ITEM LOT FORMAT ---
            let itemLookup = search.lookupFields({
                type: search.Type.ITEM,
                id: itemId,
                columns: ['custitem_aln_2_number_format']
            });
            let lotFormatId = itemLookup.custitem_aln_2_number_format.length > 0 ? itemLookup.custitem_aln_2_number_format[0].value : null;
            
            let lotConfigs = [];
            let entityGroupInitialLot = "";

            // --- GET LOT FORMAT CONFIGURATION ---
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

                let needsEntityGroup = lotConfigs.some(c => c.config == '102');
                if (needsEntityGroup) {
                    let operationLineCount = objRecord.getLineCount({ sublistId: SUBLIST_OPERATION });
                    if (operationLineCount > 0) {
                        let operationName = objRecord.getSublistText({ sublistId: SUBLIST_OPERATION, fieldId: 'workcenter', line: 0 }) ||
                                            objRecord.getSublistValue({ sublistId: SUBLIST_OPERATION, fieldId: 'workcenter', line: 0 });
                        
                        if (operationName) {
                            search.create({
                                type: "entitygroup",
                                filters: [["groupname", "is", operationName]],
                                columns: ["custentity_abj_pdt_initial_lot"]
                            }).run().each(function(result){
                                entityGroupInitialLot = result.getValue({ name: "custentity_abj_pdt_initial_lot" }) || "";
                                return false; 
                            });
                        }
                    }
                }
            }

            // --- GET RUN NUMBERS FOR LOT FORMAT ---
            let runNumber110 = "", runNumber103 = "", runNumber106 = "", runNumber105 = "", runNumber109 = "", runNumber104 = "", runNumber118 = "";

            if (postingPeriod) {
                const getCount = (filters) => {
                    let count = 0;
                    search.create({
                        type: "transaction",
                        settings: [{"name":"consolidationtype","value":"ACCTTYPE"}],
                        filters: filters,
                        columns: [search.createColumn({name: "tranid", summary: "COUNT"})]
                    }).run().each(result => {
                        count = parseInt(result.getValue({ name: "tranid", summary: "COUNT" }) || 0);
                        return false;
                    });
                    return (count + 1).toString();
                };

                if (lotConfigs.some(c => c.config == '110')) runNumber110 = getCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","5"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '103')) runNumber103 = getCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","123","124"], "AND", ["item","anyof","738"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '106')) runNumber106 = getCount([["type","anyof","WOCompl"], "AND", ["subsidiary","anyof","4"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '105')) runNumber105 = getCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","129","130"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '109')) runNumber109 = getCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","126","127"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '104')) runNumber104 = getCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","125"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '118')) runNumber118 = getCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","128"], "AND", ["postingperiod","abs", postingPeriod]]);
            }

            // --- BUILD INVENTORY DETAIL ---
            let invDetail = objRecord.getSubrecord({ fieldId: 'inventorydetail' });
            
            let existingLines = invDetail.getLineCount({ sublistId: 'inventoryassignment' });
            for (let i = existingLines - 1; i >= 0; i--) {
                invDetail.removeLine({ sublistId: 'inventoryassignment', line: i });
            }

            let createdFromId = objRecord.getValue({ fieldId: 'createdfrom' });

            for (let i = 0; i < qtyArr.length; i++) {
                let currentQty = safeParseFloat(qtyArr[i]);
                if (currentQty <= 0) continue;

                let currentNetWeight = safeParseFloat(weightArr[i] || 0);
                let lotName = "";
                let seqNum = i + 1;

                if (!lotFormatId) {
                    lotName = seqNum.toString(); 
                } else {
                    lotConfigs.forEach(cfg => {
                        if (cfg.config == '13') lotName += (cfg.text || '');
                        else if (cfg.config == '102') lotName += entityGroupInitialLot;
                        else if (cfg.config == '4') lotName += yearStr;
                        else if (cfg.config == '11') lotName += monthStr;
                        else if (cfg.config == '7') lotName += seqNum.toString();
                        else if (cfg.config == '117') lotName += monthChar;
                        else if (cfg.config == '110') lotName += runNumber110;
                        else if (cfg.config == '103') lotName += runNumber103;
                        else if (cfg.config == '106') lotName += runNumber106;
                        else if (cfg.config == '105') lotName += runNumber105;
                        else if (cfg.config == '109') lotName += runNumber109;
                        else if (cfg.config == '104') lotName += runNumber104;
                        else if (cfg.config == '118') lotName += runNumber118;
                    });
                }

                // Masukkan nama Lot dan Net Weight ke Map
                lotWeightMap[lotName] = currentNetWeight;

                invDetail.insertLine({ sublistId: 'inventoryassignment', line: i });
                invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'receiptinventorynumber', line: i, value: lotName }); 
                invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'quantity', line: i, value: currentQty });
                invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'inventorystatus', line: i, value: 2 });
                invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'custitemnumber_aln_manufactured_date', line: i, value: tranDate });
                
                if (createdFromId) {
                    invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'custitemnumber_abj_pdt_link_wo', line: i, value: createdFromId });
                }
            }
        } catch (e) {
            log.error("Error setting Inventory Detail", e.message);
        }

        return lotWeightMap; // Return Map untuk update terpisah
    };

    /**
     * UPDATE LANGSUNG KE RECORD INVENTORY NUMBER
     */
    const updateInventoryNumberNetWeight = (itemId, lotWeightMap) => {
        let lotNames = Object.keys(lotWeightMap);
        if (lotNames.length === 0 || !itemId) return;

        try {
            // Bangun Array Filter OR untuk semua Lot Name yang ter-generate
            let lotFilters = [];
            for (let i = 0; i < lotNames.length; i++) {
                lotFilters.push(["inventorynumber", "is", lotNames[i]]);
                if (i < lotNames.length - 1) lotFilters.push("OR");
            }

            const invNumSearch = search.create({
                type: search.Type.INVENTORY_NUMBER,
                filters: [
                    ["item", "anyof", itemId],
                    "AND",
                    lotFilters
                ],
                columns: ["internalid", "inventorynumber"]
            });

            invNumSearch.run().each(result => {
                let internalId = result.id;
                let lotText = result.getValue("inventorynumber");
                let targetWeight = lotWeightMap[lotText];

                if (targetWeight !== undefined) {
                    record.submitFields({
                        type: record.Type.INVENTORY_NUMBER,
                        id: internalId,
                        values: {
                            'custitemnumber_abj_pdt_net_weight': targetWeight
                        },
                        options: { ignoreMandatoryFields: true }
                    });
                    log.debug('Lot Updated', `ID: ${internalId} | Lot: ${lotText} | Weight: ${targetWeight}`);
                }
                return true; 
            });
        } catch (e) {
            log.error('Error updating Inventory Number', e.message);
        }
    };

    const afterSubmit = (context) => {
        if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.COPY && context.type !== context.UserEventType.EDIT) {
            return;
        }

        const newRecord = context.newRecord;
        const subsidiary = newRecord.getValue({ fieldId: 'subsidiary' });

        if (String(subsidiary) !== '4') {
            return; // Berhenti jika bukan 4
        }

        try {
            const objRecord = record.load({
                type: newRecord.type,
                id: newRecord.id,
                isDynamic: false
            });

            let qtyString = objRecord.getValue({ fieldId: 'custbody_abj_pdt_qty_per_lot_woc' }) || '';
            let weightString = objRecord.getValue({ fieldId: 'custbody_abj_pdt_net_weight_per_lot' }) || '';

            if (!qtyString) return;

            let qtyArr = qtyString.split('|');
            let weightArr = weightString.split('|');

            // --- SET TOTAL QTY ---
            let totalQty = 0;
            for (let i = 0; i < qtyArr.length; i++) {
                totalQty += safeParseFloat(qtyArr[i]);
            }
            objRecord.setValue({ fieldId: 'quantity', value: totalQty });

            let lotWeightMap = setLotAndInventoryDetail(objRecord, qtyArr, weightArr);

            let savedRecordId = objRecord.save({
                enableSourcing: false, 
                ignoreMandatoryFields: true
            });

            log.debug('Transaction Saved', `Record ID: ${savedRecordId} berhasil disubmit dengan total qty: ${totalQty}`);

            let itemId = objRecord.getValue({ fieldId: 'item' });
            updateInventoryNumberNetWeight(itemId, lotWeightMap);

        } catch (error) {
            log.error({
                title: 'Error in afterSubmit',
                details: `Message: ${error.message} | Stack: ${error.stack}`
            });
        }
    };

    return {
        afterSubmit: afterSubmit
    };
});