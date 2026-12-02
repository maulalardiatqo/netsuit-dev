/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(["N/runtime", "N/log", "N/record", "N/search"], (runtime, log, record, search) => {
    function beforeLoad(context) {
        if (context.type === context.UserEventType.CREATE || context.type === context.UserEventType.EDIT) {
            var form = context.form;
            var rec = context.newRecord;
            form.addButton({
                id: 'custpage_btn_generate_je',
                label: "Generate JE List",
                functionName: "onClickGenerate()"
            });
            context.form.clientScriptModulePath = "SuiteScripts/abj_cs_recon_bank_outlet.js";
        }
    }

    const CONFIG = {
        SUBLIST_RECON_LINK: 'recmachcustrecord_abj_id_reconciliation_link',
        FIELD_JE_ID: 'custrecord_abj_id_journal_entry',
        FIELD_JE_RECON_LINK: 'custbody_abj_id_link_reconciliation',
        FIELD_CS_RAW_DATA: 'custbody_abj_cash_sales_to_recon',
        FIELD_OUTLET: 'custbody_abj_outlet',
        FIELD_SOS_ACCOUNT: 'custbody_sos_account',
        FIELD_CUST_PAYMENT_LINK: 'custbody_abj_id_customer_payment',
        FIELD_RECON_TRANSACTION: 'custbody_abj_recon_transaction'
    };

    /**
     * Entry point afterSubmit
     * @param {Object} context
     */
    const afterSubmit = (context) => {
        try {
            // 1. Guard clause: Hanya jalankan saat CREATE atau EDIT (hindari loop dari XEDIT submitFields)
            if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
                return;
            }

            const newRecord = context.newRecord;
            const sourceRecordId = newRecord.id;
            const sourceRecordType = newRecord.type;

            // 2. Step 1: Update Journal Entries dari sublist
            updateLinkedJournals(newRecord, sourceRecordId);

            // Cegah pembuatan Customer Payment ganda jika sudah pernah terbentuk sebelumnya
            const existingPaymentId = newRecord.getValue({ fieldId: CONFIG.FIELD_CUST_PAYMENT_LINK });
            if (existingPaymentId) {
                log.audit('Skip Payment Creation', `Record ${sourceRecordId} sudah memiliki Customer Payment ID: ${existingPaymentId}`);
                return;
            }

            // 3. Step 2: Parse data Cash Sale & cari internal ID via Saved Search
            const rawCashSalesText = newRecord.getValue({ fieldId: CONFIG.FIELD_CS_RAW_DATA });
            const cashSaleAmountMap = parseCashSalesString(rawCashSalesText);

            if (cashSaleAmountMap.size === 0) {
                log.debug('No Cash Sales', 'Field custbody_abj_cash_sales_to_recon kosong atau tidak valid.');
                return;
            }

            const foundCashSales = findCashSalesByTranIds(Array.from(cashSaleAmountMap.keys()));
            log.debug('foundCashSales', foundCashSales)
            if (foundCashSales.length === 0) {
                log.audit('Cash Sales Not Found', 'Tidak ada Cash Sale yang cocok dengan kriteria pencarian.');
                return;
            }

            // 4. Step 3: Buat record Customer Payment
            const paymentId = createCustomerPayment({
                sourceRecord: newRecord,
                cashSales: foundCashSales,
                amountMap: cashSaleAmountMap
            });

            // 5. Step 4: Set ID Customer Payment ke semua Cash Sale ter-apply & record asal
            if (paymentId) {
                updateCustomerPaymentReference(sourceRecordType, sourceRecordId, foundCashSales, paymentId);
                log.audit('Process Completed', `Customer Payment ID ${paymentId} berhasil dibuat dan di-link ke ${foundCashSales.length} Cash Sale.`);
            }

        } catch (error) {
            log.error('Error in afterSubmit Reconciliation', {
                message: error.message,
                stack: error.stack
            });
        }
    };

    /**
     * Step 1: Kumpulkan unique JE ID dari sublist dan update field link pada masing-masing JE
     */
    const updateLinkedJournals = (sourceRecord, sourceRecordId) => {
        const lineCount = sourceRecord.getLineCount({ sublistId: CONFIG.SUBLIST_RECON_LINK });
        if (lineCount <= 0) return;

        const uniqueJeIds = new Set();
        for (let i = 0; i < lineCount; i++) {
            const jeId = sourceRecord.getSublistValue({
                sublistId: CONFIG.SUBLIST_RECON_LINK,
                fieldId: CONFIG.FIELD_JE_ID,
                line: i
            });
            if (jeId) {
                uniqueJeIds.add(String(jeId));
            }
        }

        uniqueJeIds.forEach((jeId) => {
            try {
                record.submitFields({
                    type: record.Type.JOURNAL_ENTRY,
                    id: jeId,
                    values: {
                        [CONFIG.FIELD_JE_RECON_LINK]: sourceRecordId
                    },
                    options: {
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    }
                });
            } catch (e) {
                log.error(`Failed updating JE ID: ${jeId}`, e.message);
            }
        });
    };

    /**
     * Step 2a: Parse string delimited "TRANID|AMOUNT" menjadi Map<tranId, amount>
     */
    const parseCashSalesString = (rawText) => {
        const resultMap = new Map();
        if (!rawText || typeof rawText !== 'string') return resultMap;

        const lines = rawText.split(/\r?\n/);
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            const [rawTranId, rawAmount] = trimmed.split('|');
            const tranId = rawTranId ? rawTranId.trim() : '';
            const amount = rawAmount ? parseFloat(rawAmount.trim()) : 0;

            if (tranId && !isNaN(amount)) {
                if (resultMap.has(tranId)) {
                    log.debug('Duplicate TranID Ignored', `Nomor ${tranId} muncul lebih dari sekali di text field.`);
                } else {
                    resultMap.set(tranId, amount);
                }
            }
        }
        return resultMap;
    };

    /**
     * Step 2b: Eksekusi single search untuk mengambil seluruh Cash Sale berdasarkan tranid
     */
    const findCashSalesByTranIds = (tranIds) => {
        const results = [];
        if (!tranIds || tranIds.length === 0) return results;

        // Bangun filter OR dinamis untuk semua nomor cash sale
        const tranIdFilters = [];
        tranIds.forEach((id, index) => {
            if (index > 0) tranIdFilters.push('OR');
            tranIdFilters.push(['numbertext', 'is', id]);
        });
        log.debug('tranIdFilters', tranIdFilters);

        const cashsaleSearchObj = search.create({
            type: search.Type.CASH_SALE,
            settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
            filters: [
                ['type', 'anyof', 'CashSale'],
                'AND',
                ['mainline', 'is', 'F'],
                'AND',
                ['accounttype', 'anyof', 'AcctRec'],
                'AND',
                tranIdFilters
            ],
            columns: [
                search.createColumn({ name: 'internalid' }),
                search.createColumn({ name: 'tranid' }),
                search.createColumn({ name: 'entity' }),
                search.createColumn({ name: 'account' }),
                search.createColumn({ name: 'department', label: 'Department' })
            ]
        });

        const pagedData = cashsaleSearchObj.runPaged({ pageSize: 1000 });
        pagedData.pageRanges.forEach((pageRange) => {
            const currentPage = pagedData.fetch({ index: pageRange.index });
            currentPage.data.forEach((res) => {
                results.push({
                    internalId: String(res.getValue({ name: 'internalid' })),
                    tranId: String(res.getValue({ name: 'tranid' })).trim(),
                    entity: res.getValue({ name: 'entity' }),
                    account: res.getValue({ name: 'account' }),
                    department: res.getValue({ name: 'department' })
                });
            });
        });

        return results;
    };

    /**
     * Helper: Ambil account dari baris debit pertama pada sublist 'line' record asal
     */
    const getFirstDebitAccount = (sourceRecord) => {
        const lineCount = sourceRecord.getLineCount({ sublistId: 'line' });
        for (let i = 0; i < lineCount; i++) {
            const debitAmount = parseFloat(sourceRecord.getSublistValue({
                sublistId: 'line',
                fieldId: 'debit',
                line: i
            })) || 0;

            if (debitAmount > 0) {
                return sourceRecord.getSublistValue({
                    sublistId: 'line',
                    fieldId: 'account',
                    line: i
                });
            }
        }
        return null;
    };

    /**
     * Step 3: Create & Save Customer Payment dan apply daftar Cash Sale
     */
    const createCustomerPayment = ({ sourceRecord, cashSales, amountMap }) => {
        const firstCashSale = cashSales[0];
        const departmentCashsale = firstCashSale.department;
        log.debug('departmentCashsale', departmentCashsale);

        const subsidiaryId = sourceRecord.getValue({ fieldId: 'subsidiary' });
        const tranDate = sourceRecord.getValue({ fieldId: 'trandate' });
        const locationId = sourceRecord.getValue({ fieldId: CONFIG.FIELD_OUTLET });
        const sosAccountId = getFirstDebitAccount(sourceRecord);

        // Gunakan isDynamic: true agar sublist 'apply' otomatis ter-populate saat customer & aracct di-set
        const paymentRec = record.create({
            type: record.Type.CUSTOMER_PAYMENT,
            isDynamic: true,
            defaultValues: {
                entity: firstCashSale.entity
            }
        });

        if (subsidiaryId) {
            paymentRec.setValue({ fieldId: 'subsidiary', value: subsidiaryId });
        }
        if (tranDate) {
            paymentRec.setValue({ fieldId: 'trandate', value: tranDate });
        }
        if (firstCashSale.account) {
            paymentRec.setValue({ fieldId: 'aracct', value: firstCashSale.account });
        }
        if (locationId) {
            paymentRec.setValue({ fieldId: 'location', value: locationId });
        }
        paymentRec.setValue({ fieldId: 'account', value: "852" });
        
        if (sosAccountId) {
            paymentRec.setValue({ fieldId: CONFIG.FIELD_SOS_ACCOUNT, value: sosAccountId });
        }
        if (departmentCashsale) {
            paymentRec.setValue({ fieldId: 'department', value: departmentCashsale });
        }

        // Buat lookup Map<internalId, amountToApply>
        const applyLookup = new Map();
        cashSales.forEach((cs) => {
            const amount = amountMap.get(cs.tranId);
            if (amount !== undefined) {
                applyLookup.set(cs.internalId, amount);
            }
        });

        // Loop sublist 'apply' pada Customer Payment
        const applyLineCount = paymentRec.getLineCount({ sublistId: 'apply' });
        let appliedCount = 0;

        for (let i = 0; i < applyLineCount; i++) {
            const docId = String(paymentRec.getSublistValue({
                sublistId: 'apply',
                fieldId: 'doc',
                line: i
            }));

            if (applyLookup.has(docId)) {
                const amountToApply = applyLookup.get(docId);

                paymentRec.selectLine({ sublistId: 'apply', line: i });
                paymentRec.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'apply', value: true });
                paymentRec.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'amount', value: amountToApply });
                paymentRec.commitLine({ sublistId: 'apply' });

                const appliedIds = new Set();
                const missingIds = [...applyLookup.keys()].filter(id => !appliedIds.has(id));
                log.audit('Apply Summary', {
                    totalApplySublistLines: applyLineCount,
                    targetCount: applyLookup.size,
                    appliedCount: appliedCount,
                    missingFromApplySublist: missingIds
                });

                appliedCount++;
            }
        }

        if (appliedCount === 0) {
            log.error('No Transactions Applied', 'Tidak ada Cash Sale dari hasil search yang ditemukan di sublist apply Customer Payment.');
            return null;
        }

        return paymentRec.save({
            enableSourcing: true,
            ignoreMandatoryFields: false
        });
    };

    /**
     * Step 4: Set ID Customer Payment & ID Record Asal ke semua Cash Sale terkait, serta set ID Customer Payment ke record asal
     */
    const updateCustomerPaymentReference = (sourceRecordType, sourceRecordId, cashSales, paymentId) => {
        // Update semua Cash Sale yang ter-apply
        cashSales.forEach((cs) => {
            try {
                record.submitFields({
                    type: record.Type.CASH_SALE,
                    id: cs.internalId,
                    values: {
                        [CONFIG.FIELD_CUST_PAYMENT_LINK]: paymentId,
                        [CONFIG.FIELD_RECON_TRANSACTION]: sourceRecordId
                    },
                    options: {
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    }
                });
            } catch (e) {
                log.error(`Failed updating Cash Sale ID: ${cs.internalId}`, e.message);
            }
        });

        record.submitFields({
            type: sourceRecordType,
            id: sourceRecordId,
            values: {
                [CONFIG.FIELD_CUST_PAYMENT_LINK]: paymentId
            },
            options: {
                enableSourcing: false,
                ignoreMandatoryFields: true
            }
        });
    };

    return {
        beforeLoad: beforeLoad,
        afterSubmit: afterSubmit
    };
});