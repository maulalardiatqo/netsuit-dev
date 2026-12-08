/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/search', 'N/query', 'N/format', 'N/runtime'], 
function(record, search, query, format, runtime) {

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

    function afterSubmit(context) {
        const allowedContexts = [
            context.UserEventType.CREATE,
            context.UserEventType.EDIT,
            context.UserEventType.COPY,
            context.UserEventType.PAYBILLS
        ];

        if (!allowedContexts.includes(context.type)) return;

        try {
            const currentRecord = context.newRecord;
            const recType = currentRecord.type;
            const configRules = transactionConfig[recType];
            log.debug('configRules', configRules)
            if (!configRules) return;
            log.debug('masuk')
            const controlRec = record.load({ type: 'customrecord_bm_budget_control', id: 1 });
            const warnLineMsg = controlRec.getValue('custrecord_bm_warn_line');
            const warnHeadMsg = controlRec.getValue('custrecord_bm_budget_head_msg');

            const rec = record.load({ type: recType, id: currentRecord.id, isDynamic: false });
            const subsidiaryId = rec.getValue('subsidiary');
            const headerPeriod = rec.getValue('postingperiod');
            const tranDate = rec.getValue('trandate');
            let trandatePeriod = null;

            let itemIds = [];
            configRules.forEach(rule => {
                if (rule.accountSource === 'item') {
                    const lineCount = rec.getLineCount({ sublistId: rule.sublistId });
                    for (let i = 0; i < lineCount; i++) {
                        const itemId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: rule.accountField, line: i });
                        if (itemId && !itemIds.includes(itemId)) itemIds.push(itemId);
                    }
                }
                if (rule.periodSource === 'trandate' && !trandatePeriod) {
                    trandatePeriod = getPeriodByDate(tranDate);
                }
            });

            const itemAccountMap = itemIds.length > 0 ? getBulkItemAccounts(itemIds) : {};
            let hasWarning = false;

            configRules.forEach(rule => {
                const lineCount = rec.getLineCount({ sublistId: rule.sublistId });

                for (let i = 0; i < lineCount; i++) {
                    let amountCompare = parseFloat(rec.getSublistValue({ sublistId: rule.sublistId, fieldId: rule.amountField, line: i })) || 0;
                    
                    if (amountCompare === 0 && rule.amountField === 'grossamt') {
                        amountCompare = parseFloat(rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'amount', line: i })) || 0;
                    }

                    const accountId = rule.accountSource === 'item' 
                        ? itemAccountMap[rec.getSublistValue({ sublistId: rule.sublistId, fieldId: rule.accountField, line: i })]
                        : rec.getSublistValue({ sublistId: rule.sublistId, fieldId: rule.accountField, line: i });

                    const periodId = rule.periodSource === 'trandate' ? trandatePeriod : headerPeriod;
                    const departmentId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'department', line: i });
                    const classId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'class', line: i });
                    
                    const budgPeriodId = rec.getSublistValue({ sublistId: rule.sublistId, fieldId: 'cseg_abj_budgperiod', line: i });
                    log.debug('data', {accountId : accountId, subsidiaryId : subsidiaryId, budgPeriodId : budgPeriodId})
                    if (!accountId || !periodId || !subsidiaryId || !budgPeriodId) {
                        continue;
                    }

                    const budgetData = getBudgetConsumption({
                        postingPeriod: periodId,
                        budgPeriod: budgPeriodId,
                        subsidiary: subsidiaryId,
                        account: accountId,
                        department: departmentId,
                        classId: classId
                    });
                    log.debug('budgetData', budgetData)
                    log.debug('budgetData.consumeAmount', budgetData.consumeAmount)
                    log.debug('budgetData.remainingAmount', budgetData.remainingAmount)
                    log.debug('rule.sublistId', rule.sublistId)
                    rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_abj_consume_amount', line: i, value: budgetData.consumeAmount });
                    rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_bm_budgetamountconsumed', line: i, value: budgetData.consumeAmount });
                    rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_abj_remaining_amount', line: i, value: budgetData.remainingAmount });
                    rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_abj_budget_amount', line: i, value: budgetData.budgetAmount });
                    rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_bm_budgetamount', line: i, value: budgetData.budgetAmount });
                    
                    log.debug('amountCompare', amountCompare)
                    log.debug('budgetData.remainingAmount', budgetData.remainingAmount)
                    // if (amountCompare > budgetData.remainingAmount) {
                    if( budgetData.remainingAmount < 0 ){
                        rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_abj_budget_warning', line: i, value: warnLineMsg });
                        rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_bm_budgetwarning', line: i, value: warnLineMsg });
                        
                        hasWarning = true;
                    } else {
                        rec.setSublistValue({ sublistId: rule.sublistId, fieldId: 'custcol_abj_budget_warning', line: i, value: '' });
                    }
                }
            });

            rec.setValue({ fieldId: 'custbody_abj_budget_warning_header', value: hasWarning ? warnHeadMsg : '' });
            rec.setValue({ fieldId: 'custbody_abj_last_budget_check', value : new Date()});
            
            rec.save({ enableSourcing: false, ignoreMandatoryFields: true });

        } catch (e) {
            log.error('Error in afterSubmit', e.message);
        }
    }

    // ==========================================
    // HELPER FUNCTIONS
    // ==========================================

    function getBulkItemAccounts(itemIds) {
        const accountMap = {};
        search.create({
            type: search.Type.ITEM,
            filters: [['internalid', 'anyof', itemIds]],
            columns: [
                'type',
                search.createColumn({
                    name: "formulatext",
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

    function getPeriodByDate(dateObj) {
        if (!dateObj) return null;
        
        const dateStr = format.format({ value: dateObj, type: format.Type.DATE });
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
            
            // Tambahkan filter dinamis
            let filters = loadedSearch.filters;
            filters.push(search.createFilter({ name: 'subsidiary', operator: search.Operator.ANYOF, values: dynamicFilters.subsidiary }));
            filters.push(search.createFilter({ name: 'account', operator: search.Operator.ANYOF, values: dynamicFilters.account }));
            filters.push(search.createFilter({ name: 'cseg_abj_budgperiod', operator: search.Operator.ANYOF, values: dynamicFilters.budgPeriod }));
            
            if (dynamicFilters.department) {
                filters.push(search.createFilter({ name: 'department', operator: search.Operator.ANYOF, values: dynamicFilters.department }));
            }
            if (dynamicFilters.classId) {
                filters.push(search.createFilter({ name: 'class', operator: search.Operator.ANYOF, values: dynamicFilters.classId }));
            }
            loadedSearch.filters = filters;

            // Identifikasi kolom jumlah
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

    function getBudgetConsumption(options) {
        const { postingPeriod, budgPeriod, subsidiary, account, department, classId } = options;

        const filterParams = { subsidiary, account, budgPeriod, department, classId };

        const amtPR = getSearchTotal('customsearch722', filterParams, null, true);
        log.debug('amtPR', amtPR)
        const amtPO = getSearchTotal('customsearch721', filterParams, null, true);
        log.debug('amtPO', amtPO)
        const amtOther = getSearchTotal('customsearch744', filterParams);
        log.debug('amtOther', amtOther)
        const amtActual = getSearchTotal('customsearch747', filterParams);
        log.debug('amtActual', amtActual)
        let budgetAmount = 0;
        const periodLookup = search.lookupFields({
            type: search.Type.ACCOUNTING_PERIOD,
            id: postingPeriod,
            columns: ['periodname']
        });
        
        if (periodLookup && periodLookup.periodname) {
            const periodName = periodLookup.periodname; 
            const monthArr = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            const monthText = periodName.split(' ')[0];
            const yearText = periodName.split(' ')[1];
            const monthIdx = monthArr.indexOf(monthText) + 1; 
            
            let yearId = null;
            search.create({
                type: search.Type.ACCOUNTING_PERIOD,
                filters: [
                    ["isyear", "is", "T"], "AND",
                    ["periodname", "is", "FY " + yearText]
                ],
                columns: ['internalid']
            }).run().each(res => { yearId = res.id; return false; });

            if (yearId) {
                let sql = `SELECT periodamount${monthIdx} as budgamt FROM budgetimport WHERE account = ${account} AND subsidiary = ${subsidiary} AND year = ${yearId}`;
                sql += department ? ` AND department = ${department}` : ` AND department IS NULL`;
                sql += classId ? ` AND class = ${classId}` : ` AND class IS NULL`;

                const queryResults = query.runSuiteQL({ query: sql }).asMappedResults();
                if (queryResults && queryResults.length > 0) {
                    budgetAmount = parseFloat(queryResults[0].budgamt) || 0;
                }
            }
        }

        // 6. KALKULASI FINAL
        const consumeAmount = amtPR + amtPO + amtOther + amtActual;
        log.debug('consumeAmount', consumeAmount)
        const remainingAmount = budgetAmount - consumeAmount;
        log.debug('remainingAmount', remainingAmount)
        return { budgetAmount, consumeAmount, remainingAmount };
    }

    return { afterSubmit: afterSubmit };
});