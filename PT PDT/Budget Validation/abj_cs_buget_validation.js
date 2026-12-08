/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */
define(['N/search', 'N/query', 'N/format', 'N/ui/dialog', 'N/log'],
function(search, query, format, dialog, log) {

    const transactionConfig = {
        'purchaserequisition': [
            { sublistId: 'item', amountField: 'estimatedamount', accountSource: 'item', accountField: 'item', periodSource: 'trandate' }
        ],
        'purchaseorder': [
            { sublistId: 'item', amountField: 'grossamt', accountSource: 'item', accountField: 'item', periodSource: 'trandate' }
        ],
        'vendorbill': [
            { sublistId: 'item', amountField: 'grossamt', accountSource: 'item', accountField: 'item', periodSource: 'postingperiod' },
            { sublistId: 'expense', amountField: 'grossamt', accountSource: 'line', accountField: 'account', periodSource: 'postingperiod' }
        ],
        'expensereport': [
            { sublistId: 'expense', amountField: 'amount', accountSource: 'line', accountField: 'expenseaccount', periodSource: 'postingperiod' }
        ],
        'check': [
            { sublistId: 'item', amountField: 'grossamt', accountSource: 'item', accountField: 'item', periodSource: 'postingperiod' },
            { sublistId: 'expense', amountField: 'grossamt', accountSource: 'line', accountField: 'account', periodSource: 'postingperiod' }
        ]
    };

    /**
     * Catatan Penting: saveRecord wajib berjalan sinkron (tanpa async/await)
     * agar return false benar-benar menghentikan proses Save di NetSuite.
     */
    function saveRecord(context) {
        try {
            const rec = context.currentRecord;
            const recType = rec.type;
            const configRules = transactionConfig[recType];

            if (!configRules) return true;

            // Ambil pesan warning dari custom record konfigurasi
            let warnLineMsg = 'Budget Exceeded';
            let warnHeadMsg = 'Transaksi melebihi batas budget yang tersedia.';

            const controlLookup = search.lookupFields({
                type: 'customrecord_bm_budget_control',
                id: 1,
                columns: ['custrecord_bm_warn_line', 'custrecord_bm_budget_head_msg']
            });
            if (controlLookup) {
                warnLineMsg = controlLookup.custrecord_bm_warn_line || warnLineMsg;
                warnHeadMsg = controlLookup.custrecord_bm_budget_head_msg || warnHeadMsg;
            }

            const currentTranId = rec.id || null; // Terisi saat mode EDIT, kosong saat CREATE/COPY
            const subsidiaryId = rec.getValue({ fieldId: 'subsidiary' });
            const headerPeriod = rec.getValue({ fieldId: 'postingperiod' });
            const tranDate = rec.getValue({ fieldId: 'trandate' });
            const exchangeRate = parseFloat(rec.getValue({ fieldId: 'exchangerate' })) || 1;
            let trandatePeriod = null;

            // 1. Kumpulkan semua Item ID untuk bulk lookup Account & tentukan Accounting Period
            const itemIds = [];
            configRules.forEach(rule => {
                const lineCount = rec.getLineCount({ sublistId: rule.sublistId });
                if (rule.accountSource === 'item') {
                    for (let i = 0; i < lineCount; i++) {
                        const itemId = rec.getSublistValue({
                            sublistId: rule.sublistId,
                            fieldId: rule.accountField,
                            line: i
                        });
                        if (itemId && !itemIds.includes(itemId)) {
                            itemIds.push(itemId);
                        }
                    }
                }
                if ((rule.periodSource === 'trandate' || !headerPeriod) && !trandatePeriod) {
                    trandatePeriod = getPeriodByDate(tranDate);
                }
            });

            const itemAccountMap = itemIds.length > 0 ? getBulkItemAccounts(itemIds) : {};

            // 2. Petakan seluruh baris & akumulasikan nominal transaksi saat ini per kombinasi budget
            // (Penting karena saat saveRecord data belum masuk ke database)
            const evaluatedLines = [];
            const currentFormGroupTotals = {};

            configRules.forEach(rule => {
                const lineCount = rec.getLineCount({ sublistId: rule.sublistId });

                for (let i = 0; i < lineCount; i++) {
                    let amountCompare = parseFloat(rec.getSublistValue({
                        sublistId: rule.sublistId,
                        fieldId: rule.amountField,
                        line: i
                    })) || 0;

                    if (amountCompare === 0 && rule.amountField === 'grossamt') {
                        amountCompare = parseFloat(rec.getSublistValue({
                            sublistId: rule.sublistId,
                            fieldId: 'amount',
                            line: i
                        })) || 0;
                    }

                    const amountBase = amountCompare * exchangeRate;

                    const rawAccFieldVal = rec.getSublistValue({
                        sublistId: rule.sublistId,
                        fieldId: rule.accountField,
                        line: i
                    });
                    const accountId = rule.accountSource === 'item'
                        ? itemAccountMap[rawAccFieldVal]
                        : rawAccFieldVal;

                    const periodId = (rule.periodSource === 'trandate' || !headerPeriod)
                        ? trandatePeriod
                        : headerPeriod;

                    const departmentId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'department', line: i }) || '';
                    const classId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'class', line: i }) || '';
                    const budgPeriodId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'cseg_abj_budgperiod', line: i }) || '';

                    if (!accountId || !periodId || !subsidiaryId || !budgPeriodId) {
                        continue;
                    }

                    const budgetKey = `${periodId}|${budgPeriodId}|${subsidiaryId}|${accountId}|${departmentId}|${classId}`;
                    currentFormGroupTotals[budgetKey] = (currentFormGroupTotals[budgetKey] || 0) + amountBase;

                    evaluatedLines.push({
                        sublistId: rule.sublistId,
                        line: i,
                        budgetKey: budgetKey,
                        params: {
                            postingPeriod: periodId,
                            budgPeriod: budgPeriodId,
                            subsidiary: subsidiaryId,
                            account: accountId,
                            department: departmentId,
                            classId: classId,
                            excludeTranId: currentTranId
                        }
                    });
                }
            });

            // 3. Hitung konsumsi budget (dengan cache per kombinasi agar tidak lambat / boros governance)
            const dbBudgetCache = {};
            const periodMetaCache = {};
            let hasWarning = false;
            const exceededDetails = [];

            evaluatedLines.forEach(item => {
                if (!dbBudgetCache[item.budgetKey]) {
                    dbBudgetCache[item.budgetKey] = getBudgetConsumption(item.params, periodMetaCache);
                }

                const dbData = dbBudgetCache[item.budgetKey];
                const currentTxAmountForBucket = currentFormGroupTotals[item.budgetKey] || 0;

                const totalConsumeAmount = dbData.existingConsumeAmount + currentTxAmountForBucket;
                const remainingAmount = dbData.budgetAmount - totalConsumeAmount;
                const isExceeded = remainingAmount < 0;

                // Update kolom sublist menggunakan Dynamic Mode API (wajib pada ClientScript)
                rec.selectLine({ sublistId: item.sublistId, line: item.line });
                safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_abj_consume_amount', totalConsumeAmount);
                safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_bm_budgetamountconsumed', totalConsumeAmount);
                safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_abj_remaining_amount', remainingAmount);
                safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_abj_budget_amount', dbData.budgetAmount);
                safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_bm_budgetamount', dbData.budgetAmount);

                if (isExceeded) {
                    safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_abj_budget_warning', warnLineMsg);
                    safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_bm_budgetwarning', warnLineMsg);
                    hasWarning = true;

                    exceededDetails.push(
                        `• Sublist <b>${item.sublistId.toUpperCase()}</b> Baris <b>#${item.line + 1}</b> ` +
                        `(Budget: ${formatCurrency(dbData.budgetAmount)} | Total Terpakai: ${formatCurrency(totalConsumeAmount)} | Selisih: ${formatCurrency(remainingAmount)})`
                    );
                } else {
                    safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_abj_budget_warning', '');
                    safeSetCurrentSublistValue(rec, item.sublistId, 'custcol_bm_budgetwarning', '');
                }

                rec.commitLine({ sublistId: item.sublistId, ignoreRecalc: true });
            });

            safeSetValue(rec, 'custbody_abj_budget_warning_header', hasWarning ? warnHeadMsg : '');
            safeSetValue(rec, 'custbody_abj_last_budget_check', new Date());

            // 4. Jika budget terlampaui, munculkan alert & batalkan proses Save
            if (hasWarning) {
                const fullAlertMsg =
                    `<b>${warnHeadMsg}</b><br/><br/>` +
                    `${exceededDetails.join('<br/>')}<br/><br/>` +
                    `Transaksi tidak dapat disimpan. Silakan sesuaikan nominal atau hubungi tim Budget Control.`;

                dialog.alert({
                    title: 'Budget Exceeded',
                    message: fullAlertMsg
                });

                return false;
            }

            return true;

        } catch (e) {
            log.error('Error in saveRecord Budget Check', e.message);
            console.error('Error in saveRecord Budget Check:', e);
            dialog.alert({
                title: 'Gagal Memvalidasi Budget',
                message: 'Terjadi kesalahan saat mengecek budget: ' + e.message
            });
            return false;
        }
    }

    // ==========================================
    // HELPER FUNCTIONS
    // ==========================================

    function safeSetCurrentSublistValue(rec, sublistId, fieldId, value) {
        try {
            rec.setCurrentSublistValue({
                sublistId: sublistId,
                fieldId: fieldId,
                value: value,
                ignoreFieldChange: true
            });
        } catch (err) {
            // Abaikan jika custom column disembunyikan / tidak ada pada form tertentu
        }
    }

    function safeSetValue(rec, fieldId, value) {
        try {
            rec.setValue({
                fieldId: fieldId,
                value: value,
                ignoreFieldChange: true
            });
        } catch (err) {
            // Abaikan jika custom body field tidak ada pada form tertentu
        }
    }

    function formatCurrency(val) {
        try {
            return format.format({ value: val || 0, type: format.Type.CURRENCY });
        } catch (e) {
            return String(val);
        }
    }

    function getBulkItemAccounts(itemIds) {
        const accountMap = {};
        search.create({
            type: search.Type.ITEM,
            filters: [['internalid', 'anyof', itemIds]],
            columns: [
                'type',
                search.createColumn({
                    name: 'formulatext',
                    formula: "CASE WHEN {type} = 'Inventory Item' THEN {assetaccount.id} ELSE {expenseaccount.id} END"
                })
            ]
        }).run().each(res => {
            const accId = res.getValue(res.columns[1]);
            if (accId) accountMap[res.id] = accId;
            return true;
        });
        return accountMap;
    }

    function getPeriodByDate(dateInput) {
        if (!dateInput) return null;

        const dateStr = typeof dateInput === 'string'
            ? dateInput
            : format.format({ value: dateInput, type: format.Type.DATE });

        let periodId = null;

        search.create({
            type: search.Type.ACCOUNTING_PERIOD,
            filters: [
                ['startdate', 'onorbefore', dateStr], 'AND',
                ['enddate', 'onorafter', dateStr], 'AND',
                ['isadjust', 'is', 'F'], 'AND',
                ['isquarter', 'is', 'F'], 'AND',
                ['isyear', 'is', 'F']
            ],
            columns: ['internalid']
        }).run().each(res => {
            periodId = res.id;
            return false;
        });

        return periodId;
    }

    function getSearchTotal(searchId, dynamicFilters, amountColumnIndex = null, useFormulaCurrency = false) {
        let total = 0;
        try {
            const loadedSearch = search.load({ id: searchId });

            const filters = loadedSearch.filters;
            filters.push(search.createFilter({ name: 'subsidiary', operator: search.Operator.ANYOF, values: dynamicFilters.subsidiary }));
            filters.push(search.createFilter({ name: 'account', operator: search.Operator.ANYOF, values: dynamicFilters.account }));
            filters.push(search.createFilter({ name: 'cseg_abj_budgperiod', operator: search.Operator.ANYOF, values: dynamicFilters.budgPeriod }));

            if (dynamicFilters.department) {
                filters.push(search.createFilter({ name: 'department', operator: search.Operator.ANYOF, values: dynamicFilters.department }));
            }
            if (dynamicFilters.classId) {
                filters.push(search.createFilter({ name: 'class', operator: search.Operator.ANYOF, values: dynamicFilters.classId }));
            }
            // Saat mode EDIT, kecualikan transaksi ini dari DB agar tidak terhitung dua kali
            if (dynamicFilters.excludeTranId) {
                filters.push(search.createFilter({ name: 'internalid', operator: search.Operator.NONEOF, values: dynamicFilters.excludeTranId }));
            }
            loadedSearch.filters = filters;

            let targetColumn = null;
            if (useFormulaCurrency) {
                targetColumn = loadedSearch.columns.find(col => col.name === 'formulacurrency');
            } else if (amountColumnIndex !== null) {
                targetColumn = loadedSearch.columns[amountColumnIndex];
            } else {
                targetColumn = loadedSearch.columns.find(col => col.name === 'amount' && col.summary === 'SUM');
            }

            loadedSearch.run().each(result => {
                if (targetColumn) {
                    total += parseFloat(result.getValue(targetColumn)) || 0;
                }
                return true;
            });
        } catch (e) {
            log.error(`Error loading search ${searchId}`, e.message);
        }
        return total;
    }

    function getBudgetConsumption(options, periodMetaCache) {
        const { postingPeriod, budgPeriod, subsidiary, account, department, classId, excludeTranId } = options;
        const filterParams = { subsidiary, account, budgPeriod, department, classId, excludeTranId };

        const amtPR = getSearchTotal('customsearch722', filterParams, null, true);
        const amtPO = getSearchTotal('customsearch721', filterParams, null, true);
        const amtOther = getSearchTotal('customsearch744', filterParams);
        const amtActual = getSearchTotal('customsearch747', filterParams);

        let budgetAmount = 0;

        if (!periodMetaCache[postingPeriod]) {
            const periodLookup = search.lookupFields({
                type: search.Type.ACCOUNTING_PERIOD,
                id: postingPeriod,
                columns: ['periodname']
            });

            let monthIdx = 0;
            let yearId = null;

            if (periodLookup && periodLookup.periodname) {
                const periodName = periodLookup.periodname;
                const monthArr = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const parts = periodName.split(' ');
                const monthText = parts[0];
                const yearText = parts[1];
                monthIdx = monthArr.indexOf(monthText) + 1;

                if (yearText) {
                    search.create({
                        type: search.Type.ACCOUNTING_PERIOD,
                        filters: [
                            ['isyear', 'is', 'T'], 'AND',
                            ['periodname', 'is', 'FY ' + yearText]
                        ],
                        columns: ['internalid']
                    }).run().each(res => {
                        yearId = res.id;
                        return false;
                    });
                }
            }
            periodMetaCache[postingPeriod] = { monthIdx, yearId };
        }

        const { monthIdx, yearId } = periodMetaCache[postingPeriod];

        if (yearId && monthIdx > 0) {
            let sql = `SELECT periodamount${monthIdx} as budgamt FROM budgetimport WHERE account = ${account} AND subsidiary = ${subsidiary} AND year = ${yearId}`;
            sql += department ? ` AND department = ${department}` : ` AND department IS NULL`;
            sql += classId ? ` AND class = ${classId}` : ` AND class IS NULL`;

            const queryResults = query.runSuiteQL({ query: sql }).asMappedResults();
            if (queryResults && queryResults.length > 0) {
                budgetAmount = parseFloat(queryResults[0].budgamt) || 0;
            }
        }

        const existingConsumeAmount = amtPR + amtPO + amtOther + amtActual;

        return { budgetAmount, existingConsumeAmount };
    }

    return {
        saveRecord: saveRecord
    };
});