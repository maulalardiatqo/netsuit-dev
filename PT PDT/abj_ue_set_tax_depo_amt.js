/**
 * @NApiVersion 2.x
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/log'], function (record, log) {

    function beforeSubmit(context) {
        try {
            // Hanya jalankan saat Create, Edit, atau Copy
            if (context.type !== context.UserEventType.CREATE && 
                context.type !== context.UserEventType.EDIT && 
                context.type !== context.UserEventType.COPY) {
                return;
            }

            var txn = context.newRecord;
            var recordType = txn.type; 

            var taxCodeId = txn.getValue({ fieldId: 'custbody_pdt_tax_code' });
            var vendorAcc = null;
            var paymentBase = 0; 

            // ==========================================
            // LOGIC 1: Untuk CUSTOMER DEPOSIT
            // ==========================================
            if (recordType === 'customerdeposit') {
                var paymentStr = txn.getValue({ fieldId: 'payment' });
                var paymentCD = parseFloat(paymentStr) || 0;

                var exchangeRateStr = txn.getValue({ fieldId: 'exchangerate' });
                var exchangeRate = parseFloat(exchangeRateStr) || 1; 

                vendorAcc = txn.getValue({ fieldId: 'custbody_pdt_abj_cust_dep_account' });
                paymentBase = paymentCD * exchangeRate; 
            }
            // ==========================================
            // LOGIC 2: Untuk VENDOR PREPAYMENT
            // ==========================================
            else if (recordType === 'vendorprepayment' || recordType === 'vendorprepaymentapplication') {
                
                // 1. Coba ambil dari body field 'payment' terlebih dahulu
                var vpPaymentStr = txn.getValue({ fieldId: 'payment' });
                var totalPayment = parseFloat(vpPaymentStr) || 0;

                // 2. Jika 0 (mungkin karena record Application), coba cari dari sublist 'bill'
                if (totalPayment <= 0) {
                    var lineCount = txn.getLineCount({ sublistId: 'bill' });
                    for (var j = 0; j < lineCount; j++) {
                        var isApplied = txn.getSublistValue({ sublistId: 'bill', fieldId: 'apply', line: j });
                        if (isApplied === true || isApplied === 'T') {
                            var appliedAmt = txn.getSublistValue({ sublistId: 'bill', fieldId: 'amount', line: j });
                            totalPayment += parseFloat(appliedAmt) || 0;
                        }
                    }
                }
                
                vendorAcc = txn.getValue({ fieldId: 'custbody_pdt_prepayment_account' });
                paymentBase = totalPayment; 
            } 
            // ==========================================
            // LOGIC 3: Untuk DEPOSIT APPLICATION
            // ==========================================
            else if (recordType === 'depositapplication') {
                var daPaymentStr = txn.getValue({ fieldId: 'applied' });
                var totalDaPayment = parseFloat(daPaymentStr) || 0;
                log.debug('totalDaPayment', totalDaPayment)
                if (totalDaPayment <= 0) {
                    var applyLineCount = txn.getLineCount({ sublistId: 'apply' });
                    for (var k = 0; k < applyLineCount; k++) {
                        var isApp = txn.getSublistValue({ sublistId: 'apply', fieldId: 'apply', line: k });
                        if (isApp === true || isApp === 'T') {
                            var amt = txn.getSublistValue({ sublistId: 'apply', fieldId: 'amount', line: k });
                            totalDaPayment += parseFloat(amt) || 0;
                        }
                    }
                }
                
                vendorAcc = txn.getValue({ fieldId: 'custbody_pdt_abj_cust_dep_account' });
                paymentBase = totalDaPayment; 
            }
            else {
                return; 
            }

            log.debug('taxCodeId', taxCodeId)
            log.debug('vendorAcc', vendorAcc)
            log.debug('paymentBase', paymentBase)
            
            if (!taxCodeId || !vendorAcc || paymentBase <= 0) {
                log.debug('Custom UE Skipped', 'Missing tax code, account, or payment is 0 on ' + recordType + '. Payment Base: ' + paymentBase);
                return;
            }

            // Load record pajak untuk mendapatkan rate
            var taxRecord = record.load({
                type: record.Type.SALES_TAX_ITEM,
                id: taxCodeId
            });

            var rawRate = taxRecord.getValue({ fieldId: 'rate' });
            var rateStr = rawRate ? String(rawRate).replace('%', '') : '0';
            var rate = parseFloat(rateStr) || 0;

            var vendorAmount = paymentBase;
            var vatAmount = 0;

            if (rate > 0) {
                vendorAmount = Math.round(((100 / (100 + rate)) * paymentBase) * 100) / 100;
                vatAmount = Math.round((paymentBase - vendorAmount) * 100) / 100;
            }

            // ==========================================
            // KONDISI KHUSUS DEPOSIT APPLICATION (MINUS)
            // ==========================================
            if (recordType === 'depositapplication') {
                vatAmount = -Math.abs(vatAmount);
                vendorAmount = -Math.abs(vendorAmount);
            }

            // ==========================================
            // SET VALUES KE BODY FIELDS
            // ==========================================
            log.debug('Calculated Amounts', 'vatAmount: ' + vatAmount + ' | vendorAmount: ' + vendorAmount);
            
            txn.setValue({
                fieldId: 'custbody_abj_tax_amount_dp',
                value: vatAmount
            });
            
            txn.setValue({
                fieldId: 'custbody_abj_deposit_amount',
                value: vendorAmount
            });

            log.debug('Set Field Success', 'Successfully updated custom fields on ' + recordType);

        } catch (e) {
            log.error('Error in UE Before Submit', e.toString());
        }
    }

    return {
        beforeSubmit: beforeSubmit
    };
});