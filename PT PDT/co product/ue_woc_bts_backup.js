/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(['N/record', 'N/search', 'N/log', 'N/task'], (record, search, log, task) => {

    const SUBLIST_OPERATION = 'operation';
    const TARGET_SUBSIDIARY = '5';

    /**
     * Helper untuk mendapatkan jumlah Work Order + 1 berdasarkan Posting Period (Untuk BTS)
     */
    const getBatchBtsCount = (postingPeriodId) => {
        if (!postingPeriodId) return 1;

        let count = 0;
        const workorderSearchObj = search.create({
            type: "workorder",
            settings: [{"name": "consolidationtype", "value": "ACCTTYPE"}],
            filters: [
                ["subsidiary", "anyof", TARGET_SUBSIDIARY],
                "AND",
                ["type", "anyof", "WorkOrd"],
                "AND",
                ["postingperiod", "abs", postingPeriodId]
            ],
            columns: [
                search.createColumn({ name: "tranid", summary: "COUNT" })
            ]
        });

        workorderSearchObj.run().each(function(result) {
            count = parseInt(result.getValue({ name: "tranid", summary: "COUNT" }) || 0);
            return false;
        });

        return count + 1;
    };

    /**
     * Helper dari script original untuk menghitung Run Number
     */
    const getRunCount = (filters) => {
        let count = 0;
        search.create({
            type: "transaction",
            settings: [{"name": "consolidationtype", "value": "ACCTTYPE"}],
            filters: filters,
            columns: [search.createColumn({name: "tranid", summary: "COUNT"})]
        }).run().each(result => {
            count = parseInt(result.getValue({ name: "tranid", summary: "COUNT" }) || 0);
            return false;
        });
        return (count + 1).toString();
    };

    /**
     * Update langsung ke Record Inventory Number
     */
    const updateInventoryNumbers = (itemId, lotNames, updateValues) => {
        if (lotNames.length === 0 || !itemId) return;

        try {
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

                try {
                    record.submitFields({
                        type: record.Type.INVENTORY_NUMBER,
                        id: internalId,
                        values: updateValues,
                        options: { ignoreMandatoryFields: true }
                    });
                    log.debug('Lot Updated', `ID: ${internalId} | Lot: ${lotText} updated successfully.`);
                } catch (updateErr) {
                    log.error('Error submitting fields for Lot ' + lotText, updateErr.message);
                }
                return true; 
            });
        } catch (e) {
            log.error('Error in updateInventoryNumbers search', e.message);
        }
    };

    const afterSubmit = (context) => {
        if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
            return;
        }

        const newRecord = context.newRecord;
        const subsidiary = newRecord.getValue({ fieldId: 'subsidiary' });

        // 1. Script hanya berjalan jika subsidiary = 5
        if (String(subsidiary) !== TARGET_SUBSIDIARY) return; 

        try {
            const objRecord = record.load({
                type: newRecord.type,
                id: newRecord.id,
                isDynamic: false
            });

            let itemId = objRecord.getValue({ fieldId: 'item' });
            let postingPeriod = objRecord.getValue({ fieldId: 'postingperiod' });
            let tranDateVal = objRecord.getValue({ fieldId: 'trandate' });
            let createdFromId = objRecord.getValue({ fieldId: 'createdfrom' });

            if (!itemId) return;

            // --- PERSIAPAN VARIABEL TANGGAL ---
            let tranDate = (!tranDateVal) ? new Date() : (typeof tranDateVal === 'string' || tranDateVal instanceof String) ? new Date(tranDateVal) : tranDateVal;
            let fullYear = tranDate.getFullYear();
            let yearStr = fullYear.toString().substring(2); 
            let month = tranDate.getMonth();
            let monthStr = (month + 1).toString().padStart(2, '0'); 
            
            // Format Original Lot (Kapital A, B, C)
            let monthChar = String.fromCharCode(65 + month); 
            
            // Format Field Custom BTS (Kecil a, b, c)
            let monthCharLower = String.fromCharCode(97 + month); 
            
            let batchBtsValue = getBatchBtsCount(postingPeriod);

            // --- LOOKUP ITEM LOT FORMAT ---
            let itemLookup = search.lookupFields({
                type: search.Type.ITEM,
                id: itemId,
                columns: ['custitem_aln_2_number_format']
            });
            let lotFormatId = itemLookup.custitem_aln_2_number_format.length > 0 ? itemLookup.custitem_aln_2_number_format[0].value : null;
            
            let lotConfigs = [];
            let entityGroupInitialLot = "";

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

                if (lotConfigs.some(c => c.config == '102')) {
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

            // --- GET RUN NUMBERS ---
            let runNumber110 = "", runNumber103 = "", runNumber106 = "", runNumber105 = "", runNumber109 = "", runNumber104 = "", runNumber118 = "";
            if (postingPeriod) {
                if (lotConfigs.some(c => c.config == '110')) runNumber110 = getRunCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","5"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '103')) runNumber103 = getRunCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","123","124"], "AND", ["item","anyof","738"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '106')) runNumber106 = getRunCount([["type","anyof","WOCompl"], "AND", ["subsidiary","anyof","4"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '105')) runNumber105 = getRunCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","129","130"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '109')) runNumber109 = getRunCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","126","127"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '104')) runNumber104 = getRunCount([["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","125"], "AND", ["postingperiod","abs", postingPeriod]]);
                if (lotConfigs.some(c => c.config == '118')) runNumber118 = getRunCount([["type","anyof","WorkOrd"], "AND", ["subsidiary","anyof","2"], "AND", ["manufacturingrouting","anyof","128"], "AND", ["postingperiod","abs", postingPeriod]]);
            }

            // --- MODIFY INVENTORY DETAIL LOT NAMES ---
            let lotNamesToUpdate = [];
            let invDetail = objRecord.getSubrecord({ fieldId: 'inventorydetail' });
            
            if (invDetail) {
                let existingLines = invDetail.getLineCount({ sublistId: 'inventoryassignment' });
                
                // Looping baris yang diinput manual oleh user untuk me-replace Lot Name-nya
                for (let i = 0; i < existingLines; i++) {
                    let seqNum = i + 1;
                    let generatedLotName = "";
                    
                    // Ambil nilai custitemnumber_abj_pdt_lane_dmt & custitemnumber_abj_pdt_lane_mtm yang diisi manual oleh user pada baris inventory detail
                    let laneDmtValue = invDetail.getSublistValue({ sublistId: 'inventoryassignment', fieldId: 'custitemnumber_abj_pdt_lane_dmt', line: i }) || "";
                    let laneMtmValue = invDetail.getSublistValue({ sublistId: 'inventoryassignment', fieldId: 'custitemnumber_abj_pdt_lane_mtm', line: i }) || "";

                    // Bangun nama Lot
                    if (!lotFormatId) {
                        generatedLotName = seqNum.toString(); 
                    } else {
                        lotConfigs.forEach(cfg => {
                            if (cfg.config == '13') generatedLotName += (cfg.text || '');
                            else if (cfg.config == '102') generatedLotName += entityGroupInitialLot;
                            else if (cfg.config == '4') generatedLotName += yearStr;
                            else if (cfg.config == '11') generatedLotName += monthStr;
                            else if (cfg.config == '7') generatedLotName += seqNum.toString();
                            else if (cfg.config == '117') generatedLotName += monthChar;
                            else if (cfg.config == '110') generatedLotName += runNumber110;
                            else if (cfg.config == '103') generatedLotName += runNumber103;
                            else if (cfg.config == '106') generatedLotName += runNumber106;
                            else if (cfg.config == '105') generatedLotName += runNumber105;
                            else if (cfg.config == '109') generatedLotName += runNumber109;
                            else if (cfg.config == '104') generatedLotName += runNumber104;
                            else if (cfg.config == '118') generatedLotName += runNumber118;
                            else if (cfg.config == '107') generatedLotName += laneDmtValue;
                            else if (cfg.config == '108') generatedLotName += laneMtmValue;
                        });
                    }

                    // REPLACE Lot Name yang diinput user dengan yang di-generate
                    invDetail.setSublistValue({ sublistId: 'inventoryassignment', fieldId: 'receiptinventorynumber', line: i, value: generatedLotName });
                    
                    if (!lotNamesToUpdate.includes(generatedLotName)) {
                        lotNamesToUpdate.push(generatedLotName);
                    }
                }
            }

            // --- SAVE TRANSAKSI ---
            // Kita harus men-save transaksinya agar lot-lot dengan nama baru (replacements) terbuat di sistem
            let savedRecordId = objRecord.save({
                enableSourcing: false, 
                ignoreMandatoryFields: true
            });
            log.debug('Transaction Saved', `Record ID: ${savedRecordId} | Generated Lots: ${lotNamesToUpdate.join(', ')}`);

            // --- UPDATE RECORD INVENTORY NUMBER (LOT) ---
            if (lotNamesToUpdate.length > 0) {
                let valuesToUpdate = {
                    'custitemnumber_abj_pdt_month_bts': monthCharLower,
                    'custitemnumber_aln_manufactured_date': tranDate,
                    'custitemnumber_abj_pdt_batch_bts': batchBtsValue
                };

                if (createdFromId) {
                    valuesToUpdate['custitemnumber_abj_pdt_link_wo'] = createdFromId;
                }

                updateInventoryNumbers(itemId, lotNamesToUpdate, valuesToUpdate);
            }
            if(savedRecordId){
                let mrTask = task.create({
                    taskType: task.TaskType.MAP_REDUCE,
                    scriptId: 'customscript_abj_mr_woc_bts',  
                    params: {
                        'custscript_abj_woc_btc_id': savedRecordId         
                    }
                });

                let mrTaskId = mrTask.submit();
                log.audit('Map/Reduce Triggered', `Berhasil memanggil MR script untuk WOC ID: ${savedRecordId}. Task ID: ${mrTaskId}`);
            }
            

        } catch (error) {
            log.error({ title: 'Error in afterSubmit', details: `Message: ${error.message} | Stack: ${error.stack}` });
        }
    };

    return {
        afterSubmit: afterSubmit
    };
});