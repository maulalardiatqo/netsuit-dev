/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/search', 'N/log'], (record, search, log) => {

    /**
     * @param {Object} scriptContext
     * @param {Record} scriptContext.newRecord
     * @param {Record} scriptContext.oldRecord
     * @param {string} scriptContext.type 
     */
    function cekTypeAcc(idAcc){
        var isBank = true
        const accountSearchObj = search.create({
            type: "account",
            filters:
            [
                ["internalid","anyof",idAcc]
            ],
            columns:
            [
                search.createColumn({name: "internalid", label: "Internal ID"}),
                search.createColumn({name: "type", label: "Account Type"})
            ]
            });
        const searchResultCount = accountSearchObj.runPaged().count;
        log.debug("accountSearchObj result count",searchResultCount);
        accountSearchObj.run().each(function(result){
            var typeAcc = result.getValue({
                name: "type"
            })
            log.debug('typeAcc', typeAcc)
            if(typeAcc == "Bank"){
                isBank = true
            }
        });
        return isBank;
    }
    const afterSubmit = (scriptContext) => {
        if (scriptContext.type !== scriptContext.UserEventType.CREATE && scriptContext.type !== scriptContext.UserEventType.COPY && scriptContext.type !== scriptContext.UserEventType.EDIT) {
            return;
        }

        try {
            const newRecord = scriptContext.newRecord;
            const recordId = newRecord.id;
            const recordType = newRecord.type;
            log.debug('recordId', recordId)
            log.debug('recordType', recordType)
            var rec = record.load({
                type : recordType,
                id : recordId
            })
            var cekCfrom = rec.getValue('customform');
            log.debug('cekCfrom', cekCfrom);
            var jeType = rec.getValue('custbody_sos_journal_type');
            log.debug('jeType', jeType)
            if(cekCfrom != 168 && jeType != 1){
                return;
            }
            var lineCount = rec.getLineCount({
                sublistId : "line"
            });
            log.debug('lineCount', lineCount);
            var idAccount
            var totalCreditAmt = 0
            if(lineCount > 0){
                for(var i=0; i<lineCount; i++){
                    var debitAmount = rec.getSublistValue({
                        sublistId : "line",
                        fieldId : "debit",
                        line : i
                    })
                    log.debug('debitAmount', debitAmount)
                    if(debitAmount > 0 && !idAccount ){
                        log.debug('masuk get account')
                        var acc = rec.getSublistValue({
                            sublistId : "line",
                            fieldId : "account",
                            line : i
                        })
                        var cekAcc = cekTypeAcc(acc);
                        log.debug('cekAcc', cekAcc)
                        if(cekAcc){
                            idAccount = acc
                        }
                    }
                    var creditAmt = rec.getSublistValue({
                        sublistId : "line",
                        fieldId : "credit",
                        line : i
                    })
                    if(creditAmt > 0){
                        totalCreditAmt = Number(totalCreditAmt) + Number(creditAmt)
                    }
                }
            }
            log.debug('idAccount', idAccount)
            log.debug('totalCreditAmt', totalCreditAmt)
            if(idAccount){
                rec.setValue({
                    fieldId : "custbody_abj_bank_account_receipt",
                    value : idAccount
                })
            }
            if(totalCreditAmt > 0){
                rec.setValue({
                    fieldId : "custbody_abj_total_cross_account_bank",
                    value : totalCreditAmt
                })
            }
            rec.save();
        }catch(e){
            log.error('error in aftersubmit', e)
        }
        
    }
    return{
        afterSubmit
    }
})