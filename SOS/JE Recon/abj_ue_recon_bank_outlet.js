/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(["N/log", "N/record", "N/search"], (log, record, search) => {
    const CONFIG = {
        SUBLIST_RECON_LINK: 'recmachcustrecord_abj_id_reconciliation_link',
        FIELD_JE_ID: 'custrecord_abj_id_journal_entry',
        FIELD_JE_RECON_LINK: 'custbody_abj_id_link_reconciliation',
        FIELD_CS_RAW_DATA: 'custbody_abj_cash_sales_to_recon',
        FIELD_OUTLET: 'custbody_abj_outlet',
        FIELD_SOS_ACCOUNT: 'custbody_sos_account',
        FIELD_CUST_PAYMENT_LINK: 'custbody_abj_id_customer_payment',
        FIELD_RECON_TRANSACTION: 'custbody_abj_recon_transaction',
        FIELD_LOG_SCRIPT: 'custbody_abj_log_script',
        DEFAULT_PAYMENT_ACCOUNT: '852',
        AMOUNT_TOLERANCE: 0.005
    };

    /**
     * Helper: Tulis status & pesan hasil eksekusi script ke field custbody_abj_log_script
     */
    const writeScriptLog = (recordType, recordId, status, message) => {
        if (!recordType || !recordId) return;

        try {
            const timestamp = new Date().toISOString();
            const logText = `[${timestamp}] ${status}: ${message}`;

            record.submitFields({
                type: recordType,
                id: recordId,
                values: {
                    [CONFIG.FIELD_LOG_SCRIPT]: logText
                },
                options: {
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                }
            });
        } catch (e) {
            log.error('Failed writing script log to source record', {
                recordType,
                recordId,
                error: e.message
            });
        }
    };

    /**
     * Entry point beforeLoad
     * @param {Object} context
     */
    const beforeLoad = (context) => {
        if (context.type === context.UserEventType.CREATE || context.type === context.UserEventType.EDIT) {
            const form = context.form;
            form.addButton({
                id: 'custpage_btn_generate_je',
                label: 'Generate JE List',
                functionName: 'onClickGenerate()'
            });
            form.clientScriptModulePath = 'SuiteScripts/abj_cs_recon_bank_outlet.js';
        }
    };

    /**
     * Entry point afterSubmit
     * @param {Object} context
     */
    const afterSubmit = (context) => {
        // 1. Guard clause: Hanya jalankan saat CREATE atau EDIT (hindari loop dari XEDIT submitFields)
        if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
            return;
        }

        const newRecord = context.newRecord;
        const sourceRecordId = newRecord.id;
        const sourceRecordType = newRecord.type;

        try {
            // 2. Step 1: Update Journal Entries dari sublist
            const jeUpdateSummary = updateLinkedJournals(newRecord, sourceRecordId);
            const jeWarning = jeUpdateSummary.failedIds.length > 0
                ? ` (Peringatan: gagal update JE ID: ${jeUpdateSummary.failedIds.join(', ')})`
                : '';

            // Cegah pembuatan Customer Payment ganda jika sudah pernah terbentuk sebelumnya
            const existingPaymentId = newRecord.getValue({ fieldId: CONFIG.FIELD_CUST_PAYMENT_LINK });
            if (existingPaymentId) {
                const msg = `Dilewati - Customer Payment sudah terbentuk sebelumnya (ID: ${existingPaymentId}).${jeWarning}`;
                log.audit('Skip Payment Creation', msg);
                writeScriptLog(sourceRecordType, sourceRecordId, 'SUKSES', msg);
                return;
            }

            // 3. Step 2: Parse data Cash Sale (multi-line safe) & cari internal ID via Saved Search
            const rawCashSalesText = newRecord.getValue({ fieldId: CONFIG.FIELD_CS_RAW_DATA });
            const cashSaleAmountMap = parseCashSalesString(rawCashSalesText);
            log.debug('cashSaleAmountMap', {
                uniqueTranIdCount: cashSaleAmountMap.size,
                totalTargetLines: Array.from(cashSaleAmountMap.values()).reduce((sum, arr) => sum + arr.length, 0)
            });

            if (cashSaleAmountMap.size === 0) {
                const msg = `Field custbody_abj_cash_sales_to_recon kosong atau tidak memiliki nominal > 0.${jeWarning}`;
                log.debug('No Cash Sales', msg);
                writeScriptLog(sourceRecordType, sourceRecordId, 'GAGAL', msg);
                return;
            }

            const foundCashSales = findCashSalesByTranIds(Array.from(cashSaleAmountMap.keys()));
            log.debug('foundCashSales (Deduplicated)', { count: foundCashSales.length, data: foundCashSales });

            if (foundCashSales.length === 0) {
                const msg = `Tidak ada Cash Sale yang cocok dengan kriteria pencarian di sistem.${jeWarning}`;
                log.audit('Cash Sales Not Found', msg);
                writeScriptLog(sourceRecordType, sourceRecordId, 'GAGAL', msg);
                return;
            }

            // 4. Step 3: Buat record Customer Payment
            const paymentResult = createCustomerPayment({
                sourceRecord: newRecord,
                cashSales: foundCashSales,
                amountMap: cashSaleAmountMap
            });

            if (!paymentResult || !paymentResult.paymentId) {
                const reason = paymentResult && paymentResult.errorMessage
                    ? paymentResult.errorMessage
                    : 'Tidak ada baris Cash Sale yang berhasil ter-apply pada Customer Payment.';
                writeScriptLog(sourceRecordType, sourceRecordId, 'GAGAL', `${reason}${jeWarning}`);
                return;
            }

            // 5. Step 4: Set ID Customer Payment HANYA ke Cash Sale yang benar-benar ter-apply & record asal
            const failedCsUpdates = updateCustomerPaymentReference(
                sourceRecordType,
                sourceRecordId,
                paymentResult.appliedIds,
                paymentResult.paymentId
            );

            const csWarning = failedCsUpdates.length > 0
                ? ` | Peringatan gagal update link pada CS ID: ${failedCsUpdates.join(', ')}`
                : '';

            const unmatchedWarning = paymentResult.unmatchedTargets && paymentResult.unmatchedTargets.length > 0
                ? ` | Sisa belum ter-apply: ${paymentResult.unmatchedTargets.map(u => `${u.tranId} (${u.unmatchedAmounts.join(', ')})`).join('; ')}`
                : '';

            const successMsg = `Customer Payment ID ${paymentResult.paymentId} berhasil dibuat (${paymentResult.appliedLineCount} baris, total ${paymentResult.totalAppliedAmount}) dan di-link ke ${paymentResult.appliedIds.length} dari ${foundCashSales.length} Cash Sale.${jeWarning}${csWarning}${unmatchedWarning}`;

            log.audit('Process Completed', successMsg);
            writeScriptLog(sourceRecordType, sourceRecordId, 'SUKSES', successMsg);

        } catch (error) {
            log.error('Error in afterSubmit Reconciliation', {
                message: error.message,
                stack: error.stack
            });
            writeScriptLog(sourceRecordType, sourceRecordId, 'GAGAL', error.message || 'Terjadi kesalahan tidak terduga pada script.');
        }
    };

    /**
     * Step 1: Kumpulkan unique JE ID dari sublist dan update field link pada masing-masing JE
     */
    const updateLinkedJournals = (sourceRecord, sourceRecordId) => {
        const failedIds = [];
        const lineCount = sourceRecord.getLineCount({ sublistId: CONFIG.SUBLIST_RECON_LINK });
        if (lineCount <= 0) return { failedIds };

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
                failedIds.push(`${jeId} (${e.message})`);
            }
        });

        return { failedIds };
    };

    /**
     * Step 2a: Parse string delimited "TRANID|AMOUNT" menjadi Map<UPPERCASE_TRANID, number[]>
     * - Mendukung banyak baris untuk TRANID yang sama
     * - Mengabaikan baris dengan nominal <= 0 atau tidak valid
     * @param {string} rawText
     * @returns {Map<string, number[]>}
     */
    const parseCashSalesString = (rawText) => {
        const resultMap = new Map();
        if (!rawText || typeof rawText !== 'string') return resultMap;

        const lines = rawText.split(/\r?\n/);
        let skippedZeroOrInvalid = 0;

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            const [rawTranId, rawAmount] = trimmed.split('|');
            const tranId = rawTranId ? rawTranId.trim().toUpperCase() : '';
            const amount = rawAmount !== undefined ? parseFloat(rawAmount.trim()) : NaN;

            if (!tranId || isNaN(amount) || amount <= 0) {
                skippedZeroOrInvalid++;
                log.debug('Skipped Cash Sale Line', { line: trimmed, tranId, amount });
                continue;
            }

            if (!resultMap.has(tranId)) {
                resultMap.set(tranId, []);
            }
            resultMap.get(tranId).push(amount);
        }

        if (skippedZeroOrInvalid > 0) {
            log.audit('parseCashSalesString Summary', `Melewati ${skippedZeroOrInvalid} baris dengan nominal <= 0 atau format tidak valid.`);
        }

        return resultMap;
    };

    /**
     * Step 2b: Eksekusi single search untuk mengambil seluruh Cash Sale unik berdasarkan tranid
     */
    const findCashSalesByTranIds = (tranIds) => {
        if (!tranIds || tranIds.length === 0) return [];

        const tranIdFilters = [];
        tranIds.forEach((id, index) => {
            if (index > 0) tranIdFilters.push('OR');
            tranIdFilters.push(['numbertext', 'is', id]);
        });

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
                search.createColumn({ name: 'department' })
            ]
        });

        // Deduplikasi berdasarkan internalId (karena mainline: 'F' bisa mengembalikan >1 baris per CS)
        const uniqueResultsMap = new Map();
        const pagedData = cashsaleSearchObj.runPaged({ pageSize: 1000 });

        pagedData.pageRanges.forEach((pageRange) => {
            const currentPage = pagedData.fetch({ index: pageRange.index });
            currentPage.data.forEach((res) => {
                const internalId = String(res.getValue({ name: 'internalid' }));
                if (!uniqueResultsMap.has(internalId)) {
                    uniqueResultsMap.set(internalId, {
                        internalId: internalId,
                        tranId: String(res.getValue({ name: 'tranid' })).trim().toUpperCase(),
                        entity: res.getValue({ name: 'entity' }),
                        account: res.getValue({ name: 'account' }),
                        department: res.getValue({ name: 'department' })
                    });
                }
            });
        });

        return Array.from(uniqueResultsMap.values());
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
     * Helper: Apply satu baris pada sublist 'apply' dan validasi bahwa baris benar-benar tercentang & amount > 0
     * @returns {{ success: boolean, appliedAmount: number }}
     */
    const tryApplySublistLine = (paymentRec, lineIndex, amountToApply) => {
        if (!amountToApply || amountToApply <= 0) {
            return { success: false, appliedAmount: 0 };
        }

        paymentRec.selectLine({ sublistId: 'apply', line: lineIndex });
        paymentRec.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'apply', value: true });
        paymentRec.setCurrentSublistValue({ sublistId: 'apply', fieldId: 'amount', value: amountToApply });

        const isAppliedRaw = paymentRec.getCurrentSublistValue({ sublistId: 'apply', fieldId: 'apply' });
        const isApplied = isAppliedRaw === true || isAppliedRaw === 'T';
        const committedAmount = parseFloat(paymentRec.getCurrentSublistValue({
            sublistId: 'apply',
            fieldId: 'amount'
        })) || 0;

        if (isApplied && committedAmount > 0) {
            paymentRec.commitLine({ sublistId: 'apply' });
            return { success: true, appliedAmount: committedAmount };
        }

        paymentRec.cancelLine({ sublistId: 'apply' });
        return { success: false, appliedAmount: 0 };
    };

    /**
     * Step 3: Create & Save Customer Payment dan apply daftar Cash Sale per baris berbasis matching 'due'
     */
    const createCustomerPayment = ({ sourceRecord, cashSales, amountMap }) => {
        const firstCashSale = cashSales[0];
        const departmentCashsale = firstCashSale.department;
        const subsidiaryId = sourceRecord.getValue({ fieldId: 'subsidiary' });
        const tranDate = sourceRecord.getValue({ fieldId: 'trandate' });
        const locationId = sourceRecord.getValue({ fieldId: CONFIG.FIELD_OUTLET });
        const sosAccountId = getFirstDebitAccount(sourceRecord);

        // Siapkan defaultValues agar sublist 'apply' langsung terfilter sejak inisialisasi
        const defaultValues = {
            entity: firstCashSale.entity
        };
        if (subsidiaryId) defaultValues.subsidiary = subsidiaryId;
        if (firstCashSale.account) defaultValues.aracct = firstCashSale.account;

        const paymentRec = record.create({
            type: record.Type.CUSTOMER_PAYMENT,
            isDynamic: true,
            defaultValues: defaultValues
        });

        if (tranDate) {
            paymentRec.setValue({ fieldId: 'trandate', value: tranDate });
        }
        if (locationId) {
            paymentRec.setValue({ fieldId: 'location', value: locationId });
        }
        paymentRec.setValue({ fieldId: 'account', value: CONFIG.DEFAULT_PAYMENT_ACCOUNT });

        if (sosAccountId) {
            paymentRec.setValue({ fieldId: CONFIG.FIELD_SOS_ACCOUNT, value: sosAccountId });
        }
        if (departmentCashsale) {
            paymentRec.setValue({ fieldId: 'department', value: departmentCashsale });
        }

        // Buat lookup Map<internalId, { tranId, pendingAmounts: number[] }>
        const applyLookup = new Map();
        let totalTargetLines = 0;

        cashSales.forEach((cs) => {
            const amounts = amountMap.get(cs.tranId);
            if (amounts && amounts.length > 0) {
                applyLookup.set(cs.internalId, {
                    tranId: cs.tranId,
                    pendingAmounts: [...amounts]
                });
                totalTargetLines += amounts.length;
            }
        });

        if (totalTargetLines === 0) {
            const msg = 'Tidak ada nominal > 0 yang cocok antara hasil search dan data text.';
            log.audit('No Target Amounts', msg);
            return { paymentId: null, errorMessage: msg };
        }

        const applyLineCount = paymentRec.getLineCount({ sublistId: 'apply' });
        const appliedIds = new Set();
        const unmatchedCandidateLines = [];
        let remainingTargetLines = totalTargetLines;
        let appliedLineCount = 0;
        let totalAppliedAmount = 0;

        // PASS 1: Exact Match (due === targetAmount dalam toleransi)
        for (let i = 0; i < applyLineCount; i++) {
            const docId = String(paymentRec.getSublistValue({
                sublistId: 'apply',
                fieldId: 'doc',
                line: i
            }));

            const targetEntry = applyLookup.get(docId);
            if (!targetEntry || targetEntry.pendingAmounts.length === 0) {
                continue;
            }

            const due = parseFloat(paymentRec.getSublistValue({
                sublistId: 'apply',
                fieldId: 'due',
                line: i
            })) || 0;

            if (due <= 0) {
                continue;
            }

            const exactIdx = targetEntry.pendingAmounts.findIndex(
                (amt) => Math.abs(due - amt) <= CONFIG.AMOUNT_TOLERANCE
            );

            if (exactIdx !== -1) {
                const amountToApply = targetEntry.pendingAmounts[exactIdx];
                const applyOutcome = tryApplySublistLine(paymentRec, i, amountToApply);

                if (applyOutcome.success) {
                    targetEntry.pendingAmounts.splice(exactIdx, 1);
                    appliedIds.add(docId);
                    appliedLineCount++;
                    totalAppliedAmount += applyOutcome.appliedAmount;
                    remainingTargetLines--;

                    if (remainingTargetLines === 0) {
                        break;
                    }
                }
            } else {
                unmatchedCandidateLines.push({ line: i, docId, due });
            }
        }

        // PASS 2: Partial Payment Fallback (hanya jika masih ada sisa nominal target)
        if (remainingTargetLines > 0 && unmatchedCandidateLines.length > 0) {
            for (const candidate of unmatchedCandidateLines) {
                const targetEntry = applyLookup.get(candidate.docId);
                if (!targetEntry || targetEntry.pendingAmounts.length === 0) {
                    continue;
                }

                let bestIdx = -1;
                let bestAmt = -1;
                targetEntry.pendingAmounts.forEach((amt, idx) => {
                    if (amt <= candidate.due + CONFIG.AMOUNT_TOLERANCE && amt > bestAmt) {
                        bestAmt = amt;
                        bestIdx = idx;
                    }
                });

                if (bestIdx !== -1) {
                    const applyOutcome = tryApplySublistLine(paymentRec, candidate.line, bestAmt);

                    if (applyOutcome.success) {
                        targetEntry.pendingAmounts.splice(bestIdx, 1);
                        appliedIds.add(candidate.docId);
                        appliedLineCount++;
                        totalAppliedAmount += applyOutcome.appliedAmount;
                        remainingTargetLines--;

                        if (remainingTargetLines === 0) {
                            break;
                        }
                    }
                }
            }
        }

        // Catat sisa target yang belum ter-apply untuk audit log
        const unmatchedTargets = [];
        applyLookup.forEach((entry, docId) => {
            if (entry.pendingAmounts.length > 0) {
                unmatchedTargets.push({
                    internalId: docId,
                    tranId: entry.tranId,
                    unmatchedAmounts: entry.pendingAmounts
                });
            }
        });

        log.audit('Apply Summary', {
            totalApplySublistLines: applyLineCount,
            targetDocCount: applyLookup.size,
            targetLineCount: totalTargetLines,
            appliedDocCount: appliedIds.size,
            appliedLineCount: appliedLineCount,
            totalAppliedAmount: totalAppliedAmount,
            remainingUnmatchedLines: remainingTargetLines,
            unmatchedTargets: unmatchedTargets
        });

        if (appliedIds.size === 0 || appliedLineCount === 0) {
            const msg = `Tidak ada baris Cash Sale yang berhasil ter-apply pada Customer Payment (Total baris sublist apply: ${applyLineCount}).`;
            log.error('No Transactions Applied', msg);
            return { paymentId: null, errorMessage: msg };
        }

        const paymentId = paymentRec.save({
            enableSourcing: true,
            ignoreMandatoryFields: false
        });

        return {
            paymentId: paymentId,
            appliedIds: Array.from(appliedIds),
            appliedLineCount: appliedLineCount,
            totalAppliedAmount: totalAppliedAmount,
            unmatchedTargets: unmatchedTargets
        };
    };

    /**
     * Step 4: Set ID Customer Payment & ID Record Asal HANYA ke Cash Sale yang ter-apply, serta ke record asal
     */
    const updateCustomerPaymentReference = (sourceRecordType, sourceRecordId, appliedCashSaleIds, paymentId) => {
        const failedCsIds = [];

        appliedCashSaleIds.forEach((csId) => {
            try {
                record.submitFields({
                    type: record.Type.CASH_SALE,
                    id: csId,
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
                log.error(`Failed updating Cash Sale ID: ${csId}`, e.message);
                failedCsIds.push(`${csId} (${e.message})`);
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

        return failedCsIds;
    };

    return {
        beforeLoad,
        afterSubmit
    };
});