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
    const afterSubmit = (scriptContext) => {
        if (scriptContext.type !== scriptContext.UserEventType.CREATE) {
            return;
        }

        try {
            const newRecord = scriptContext.newRecord;
            const recordId = newRecord.id;
            const recordType = newRecord.type;
            const percentageStr = newRecord.getValue({ fieldId: 'custrecord_pdt_dhe_percentage' });
            const customerPaymentId = newRecord.getValue({ fieldId: 'custrecord_pdt_customer_payment_id' });
            log.debug('customerPaymentId', customerPaymentId)
            if (!percentageStr || !customerPaymentId) {
                log.debug('Missing Data', 'Percentage or Customer Payment ID is missing. Skipping calculation.');
                return;
            }

            const cleanPercentage = String(percentageStr).replace('%', '').trim();
            log.debug('cleanPercentage', cleanPercentage)
            const percentageValue = parseFloat(cleanPercentage);
            log.debug('percentageValue', percentageValue)
            if (isNaN(percentageValue)) {
                log.error('Invalid Data', `Percentage value is not a valid number: ${percentageStr}`);
                return;
            }
            var paymentAmt = 0
            if(customerPaymentId){
                var paymentLookup = record.load({
                    type : "customerpayment",
                    id : customerPaymentId
                });
                paymentAmt = paymentLookup.getValue('payment')
                log.debug('paymentAmt', paymentAmt)
            }else{
                log.debug('no customer id')
            }
            
            if(paymentAmt > 0){
                const paymentAmount = parseFloat(paymentAmt);
                log.debug('paymentAmount', paymentAmount)
                const calculatedAmount = paymentAmount * (percentageValue / 100);
                log.debug('calculatedAmount', calculatedAmount)
                record.submitFields({
                    type: recordType,
                    id: recordId,
                    values: {
                        'custrecord_pdt_dhe_amount': calculatedAmount
                    },
                    options: {
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    }
                });

                log.audit('Success', `Successfully updated DHE Amount to: ${calculatedAmount} for Record ID: ${recordId}`);
            }
            

        } catch (error) {
            log.error({
                title: 'Error in afterSubmit Calculation',
                details: error.message || error
            });
        }
    };

    return { afterSubmit };
});