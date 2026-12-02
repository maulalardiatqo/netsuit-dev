/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */
define(['N/search', 'N/log', 'N/record'], (search, log, record) => {

    /**
     * Function to be executed when field is changed.
     *
     * @param {Object} scriptContext
     * @param {Record} scriptContext.currentRecord - Current form record
     * @param {string} scriptContext.sublistId - Sublist name
     * @param {string} scriptContext.fieldId - Field name
     * @param {number} scriptContext.lineNum - Line number. Will be undefined if not a sublist or matrix field
     * @param {number} scriptContext.columnNum - Line number. Will be undefined if not a matrix field
     *
     * @returns {void}
     */
    const fieldChanged = (scriptContext) => {
        if (scriptContext.fieldId !== 'custrecord_pdt_dhe_percentage') {
            return;
        }

        try {
            const currentRecord = scriptContext.currentRecord;
            console.log('script triggered')
            const percentageStr = currentRecord.getValue({ fieldId: 'custrecord_pdt_dhe_percentage' });
            console.log('percentageStr', percentageStr)
            const customerPaymentId = currentRecord.getValue({ fieldId: 'custrecord_pdt_customer_payment_id' });
            console.log('customerPaymentId', customerPaymentId)
            // Validasi data kosong
            if (!percentageStr || !customerPaymentId) {
                log.debug('Missing Data', 'Percentage atau Customer Payment ID kosong. Mengosongkan field DHE Amount.');
                // Opsional: Kosongkan nilai amount jika salah satu data pendukung dihapus user
                currentRecord.setValue({
                    fieldId: 'custrecord_pdt_dhe_amount',
                    value: '',
                    ignoreFieldChange: true 
                });
                return;
            }

            // Membersihkan dan parse persentase
            const cleanPercentage = String(percentageStr).replace('%', '').trim();
            console.log('cleanPercentage', cleanPercentage)
            const percentageValue = parseFloat(cleanPercentage);
            console.log('percentageValue', percentageValue)
            if (isNaN(percentageValue)) {
                log.error('Invalid Data', `Value persentase tidak valid: ${percentageStr}`);
                return;
            }

            // OPTIMIZATION: Gunakan search.lookupFields alih-alih record.load agar tidak membuat UI Lagging
            const paymentLookup = record.load({
                type: 'customerpayment',
                id: customerPaymentId
            });
            const paymentAmtStr = paymentLookup.getValue('payment');
            console.log('paymentAmtStr',paymentAmtStr)
            if (paymentAmtStr) {
                const paymentAmount = parseFloat(paymentAmtStr);

                if (!isNaN(paymentAmount) && paymentAmount > 0) {
                    // Kalkulasi
                    const calculatedAmount = paymentAmount * (percentageValue / 100);
                    console.log('calculatedAmount', calculatedAmount)
                    // Set nilai ke layar (UI)
                    currentRecord.setValue({
                        fieldId: 'custrecord_pdt_dhe_amount',
                        value: calculatedAmount,
                        ignoreFieldChange: true // Hindari infinite loop jika ada trigger lain
                    });

                    log.debug('Success', `Berhasil kalkulasi DHE Amount: ${calculatedAmount}`);
                }
            }

        } catch (error) {
            log.error({
                title: 'Error in fieldChanged Calculation',
                details: error.message || error
            });
        }
    };

    return { 
        fieldChanged 
    };
});