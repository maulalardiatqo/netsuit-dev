/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/log'], (record, log) => {

    const afterSubmit = (context) => {
        try {
            const { type, newRecord, UserEventType } = context;
            
            if (type !== UserEventType.CREATE && 
                type !== UserEventType.EDIT && 
                type !== UserEventType.COPY) {
                return;
            }

            // Object untuk menampung field apa saja yang akan di-update
            let fieldsToUpdate = {};

            // 1. Logic untuk Withheld Amount
            const withheldAmount = newRecord.getValue({
                fieldId: 'custpage_4601_withheld'
            });

            if (withheldAmount !== '' && withheldAmount !== null && withheldAmount !== undefined) {
                fieldsToUpdate['custbody_pdt_wht_amount'] = withheldAmount;
            }

            // 2. Logic untuk Bill Detail for Payment (Sublist Apply)
            const applyLineCount = newRecord.getLineCount({ sublistId: 'apply' });
            let billDetailsArray = [];

            for (let i = 0; i < applyLineCount; i++) {
                // Pastikan hanya mengambil baris yang di-apply (dicentang)
                const isApplied = newRecord.getSublistValue({
                    sublistId: 'apply',
                    fieldId: 'apply',
                    line: i
                });

                if (isApplied === true || isApplied === 'T') {
                    let applyDate = newRecord.getSublistText({ sublistId: 'apply', fieldId: 'applydate', line: i }) || 
                                    newRecord.getSublistValue({ sublistId: 'apply', fieldId: 'applydate', line: i });
                    
                    const refNum = newRecord.getSublistValue({ sublistId: 'apply', fieldId: 'refnum', line: i });
                    const total = newRecord.getSublistValue({ sublistId: 'apply', fieldId: 'total', line: i });
                    
                    if (applyDate instanceof Date) {
                        applyDate = `${applyDate.getDate().toString().padStart(2, '0')}/${(applyDate.getMonth() + 1).toString().padStart(2, '0')}/${applyDate.getFullYear()}`;
                    }

                    // --- TAMBAHAN LOGIC FORMAT ANGKA (RIBOSAN) ---
                    let formattedTotal = '0';
                    if (total !== null && total !== undefined && total !== '') {
                        formattedTotal = Number(total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                        // formattedTotal = Number(total).toLocaleString('en-US');
                    }
                    // ---------------------------------------------

                    // Masukkan formattedTotal ke dalam array
                    billDetailsArray.push(`${applyDate} | ${refNum} | ${formattedTotal}`);
                    
                }
            }

            if (billDetailsArray.length > 0) {
                fieldsToUpdate['custbody_abj_bill_detail_for_payment'] = billDetailsArray.join('\n');
            }
            log.debug('fieldsToUpdate', fieldsToUpdate)
            
            if (Object.keys(fieldsToUpdate).length > 0) {
                record.submitFields({
                    type: newRecord.type,
                    id: newRecord.id,
                    values: fieldsToUpdate,
                    options: {
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    }
                });

                log.debug({
                    title: 'Update Berhasil',
                    details: `Record ID: ${newRecord.id} | Data Update: ${JSON.stringify(fieldsToUpdate)}`
                });
            }

        } catch (error) {
            log.error({
                title: 'Error pada afterSubmit UE Script',
                details: error.message
            });
        }
    };

    return { afterSubmit };

});