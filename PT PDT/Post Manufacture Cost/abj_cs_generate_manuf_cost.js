/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */

define(['N/currentRecord', 'N/search', 'N/ui/message', 'N/log'], (currentRecord, search, message, log) => {

    const SUBLIST_ACTUAL_COST = 'recmachcustrecord_abj_cost_variance_calculation';
    const SUBLIST_WO_ALLOCATION = 'recmachcustrecord_abj_cost_variance_calculate_1';

    const GL_ACCOUNT_IDS = [
        '467', '468', '469', '470', '471', '472', '473', '474', '475', '476',
        '477', '478', '479', '480', '481', '482', '483', '484', '485', '486',
        '487', '488', '489', '490', '491', '492', '493', '494'
    ];

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const isEmpty = (val) => (
        val === '' ||
        val === null ||
        val === undefined ||
        (Array.isArray(val) && val.length === 0)
    );

    const toNumber = (val) => {
        const parsed = parseFloat(val);
        return Number.isFinite(parsed) ? parsed : 0;
    };

    const roundDecimal = (val, decimals = 2) => {
        const factor = 10 ** decimals;
        return Math.round((toNumber(val) + Number.EPSILON) * factor) / factor;
    };

    const safeDivide = (numerator, denominator) => (denominator !== 0 ? numerator / denominator : 0);

    const cleanGroupText = (val) => (!val || val === '- None -' ? '' : String(val).trim());

    const setButtonDisabled = (isDisabled) => {
        const buttonIds = ['custpage_btn_generate_data', 'secondarycustpage_btn_generate_data'];
        buttonIds.forEach((id) => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.disabled = isDisabled;
            }
            const wrapper = document.getElementById(`tbl_${id}`);
            if (wrapper) {
                wrapper.style.pointerEvents = isDisabled ? 'none' : 'auto';
                wrapper.style.opacity = isDisabled ? '0.5' : '1';
            }
        });
    };

    const getColumnType = (sublistObj, fieldId) => {
        try {
            if (!sublistObj) return '';
            const col = sublistObj.getColumn({ fieldId });
            return col && col.type ? String(col.type).toLowerCase() : '';
        } catch (_) {
            return '';
        }
    };

    const setSublistFieldSafe = (rec, sublistObj, sublistId, fieldId, rawPayload) => {
        const isPayloadObj = rawPayload !== null && typeof rawPayload === 'object' && !Array.isArray(rawPayload);
        const rawValue = isPayloadObj ? rawPayload.value : rawPayload;
        const textFallback = isPayloadObj ? rawPayload.text : '';
        const colType = getColumnType(sublistObj, fieldId);

        if (colType === 'text' || colType === 'textarea') {
            const textToSet = !isEmpty(textFallback) ? String(textFallback) : (!isEmpty(rawValue) ? String(rawValue) : '');
            if (textToSet === '') return;

            rec.setCurrentSublistValue({
                sublistId,
                fieldId,
                value: textToSet,
                ignoreFieldChange: true
            });
            return;
        }

        if (colType === 'select' || isPayloadObj) {
            if (!isEmpty(rawValue)) {
                try {
                    rec.setCurrentSublistValue({
                        sublistId,
                        fieldId,
                        value: rawValue,
                        forceSyncSourcing: true
                    });
                    const currentVal = rec.getCurrentSublistValue({ sublistId, fieldId });
                    if (!isEmpty(currentVal)) return;
                } catch (err) {
                    console.warn(`[${sublistId}.${fieldId}] setCurrentSublistValue gagal, mencoba fallback:`, err.message);
                }
            }

            if (!isEmpty(textFallback)) {
                try {
                    rec.setCurrentSublistText({
                        sublistId,
                        fieldId,
                        text: String(textFallback),
                        forceSyncSourcing: true
                    });
                    const currentVal = rec.getCurrentSublistValue({ sublistId, fieldId });
                    if (!isEmpty(currentVal)) return;
                } catch (err) {
                    console.warn(`[${sublistId}.${fieldId}] setCurrentSublistText gagal, mencoba string value:`, err.message);
                }

                try {
                    rec.setCurrentSublistValue({
                        sublistId,
                        fieldId,
                        value: String(textFallback),
                        ignoreFieldChange: true
                    });
                } catch (err) {
                    console.error(`[${sublistId}.${fieldId}] Gagal set field:`, err.message);
                }
            }
            return;
        }

        if (isEmpty(rawValue)) return;
        if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) return;

        const finalValue = colType === 'integer' && typeof rawValue === 'number'
            ? Math.round(rawValue)
            : rawValue;

        const isUnknownType = !colType;
        try {
            rec.setCurrentSublistValue({
                sublistId,
                fieldId,
                value: finalValue,
                forceSyncSourcing: isUnknownType,
                ignoreFieldChange: !isUnknownType
            });
        } catch (err) {
            console.error(`[${sublistId}.${fieldId}] Gagal set nilai "${finalValue}" (tipe: ${colType}):`, err.message);
            throw err;
        }
    };

    const clearSublist = async (rec, sublistId) => {
        const lineCount = rec.getLineCount({ sublistId });
        if (lineCount <= 0) return;

        for (let i = lineCount - 1; i >= 0; i--) {
            rec.removeLine({
                sublistId,
                line: i,
                ignoreRecalc: true
            });
        }
        await sleep(30);
    };

    const populateSublist = async (rec, sublistId, lines, delayMs = 40) => {
        await clearSublist(rec, sublistId);
        if (!lines.length) return;

        let sublistObj = null;
        try {
            sublistObj = rec.getSublist({ sublistId });
        } catch (_) {
            sublistObj = null;
        }

        for (let idx = 0; idx < lines.length; idx++) {
            const lineData = lines[idx];
            try {
                rec.selectNewLine({ sublistId });

                for (const [fieldId, payload] of Object.entries(lineData)) {
                    setSublistFieldSafe(rec, sublistObj, sublistId, fieldId, payload);
                }

                await sleep(delayMs);
                rec.commitLine({ sublistId });
                await sleep(delayMs);
            } catch (lineErr) {
                console.error(`[${sublistId}] Gagal commit line index ${idx}:`, lineErr, lineData);
                try {
                    rec.cancelLine({ sublistId });
                } catch (_) {}
                throw lineErr;
            }
        }
    };

    const buildItemInternalIdMap = (itemNames) => {
        const uniqueNames = [...new Set(itemNames.filter((name) => !isEmpty(name)))];
        const itemMap = {};
        if (!uniqueNames.length) return itemMap;

        const filterClauses = [];
        uniqueNames.forEach((rawName) => {
            const trimmed = rawName.trim();
            const shortName = trimmed.includes(' : ') ? trimmed.split(' : ').pop().trim() : trimmed;

            if (filterClauses.length > 0) filterClauses.push('OR');
            filterClauses.push(['itemid', 'is', trimmed]);

            if (shortName !== trimmed) {
                filterClauses.push('OR');
                filterClauses.push(['itemid', 'is', shortName]);
            }
        });

        const itemSearch = search.create({
            type: 'item',
            filters: filterClauses,
            columns: [
                search.createColumn({ name: 'internalid' }),
                search.createColumn({ name: 'itemid' })
            ]
        });

        itemSearch.run().each((res) => {
            const id = res.id;
            const fullCode = String(res.getValue({ name: 'itemid' }) || '').trim();
            const shortCode = fullCode.includes(' : ') ? fullCode.split(' : ').pop().trim() : fullCode;

            if (fullCode) {
                itemMap[fullCode] = id;
                itemMap[fullCode.toLowerCase()] = id;
            }
            if (shortCode) {
                itemMap[shortCode] = id;
                itemMap[shortCode.toLowerCase()] = id;
            }
            return true;
        });

        return itemMap;
    };

    const fetchActualCostTransactions = (subsidiary, postingPeriod, costProdType) => {
        console.log('costProdType', costProdType)
        const searchColumns = [
            search.createColumn({ name: 'internalid', label: 'Internal ID' }),
            search.createColumn({ name: 'trandate', label: 'Date' }),
            search.createColumn({ name: 'postingperiod', label: 'Period' }),
            search.createColumn({ name: 'subsidiary', label: 'Subsidiary' }),
            search.createColumn({ name: 'type', label: 'Type' }),
            search.createColumn({ name: 'tranid', label: 'Document Number' }),
            search.createColumn({ name: 'account', label: 'Account' }),
            search.createColumn({
                name: 'custrecord_abj_pdt_cost_element_class',
                join: 'account',
                label: 'Cost Element Classification'
            }),
            search.createColumn({ name: 'amount', label: 'Amount' })
        ];

        const transactionSearchObj = search.create({
            type: 'transaction',
            settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
            filters: [
                ['type', 'noneof', 'WOCompl'],
                'AND',
                ['posting', 'is', 'T'],
                'AND',
                ['account', 'anyof', ...GL_ACCOUNT_IDS],
                'AND',
                ['amount', 'greaterthan', '0.00'],
                'AND',
                ['subsidiary', 'anyof', ...[].concat(subsidiary)],
                'AND',
                ['postingperiod', 'abs', postingPeriod],
                'AND',
                ['account.custrecord_abj_pdt_cost_element_class', 'anyof', ...[].concat(costProdType)]
            ],
            columns: searchColumns
        });

        const rows = [];
        let totalAmount = 0;

        const pagedData = transactionSearchObj.runPaged({ pageSize: 1000 });
        console.log('saved search 1 result count', pagedData.count);

        pagedData.pageRanges.forEach((pageRange) => {
            const page = pagedData.fetch({ index: pageRange.index });
            page.data.forEach((result) => {
                const rCols = result.columns;
                const amount = toNumber(result.getValue(rCols[8]));
                totalAmount += amount;

                const costElemVal = cleanGroupText(result.getValue(rCols[7]));
                const costElemTxt = cleanGroupText(result.getText(rCols[7]));

                rows.push({
                    custrecord_abj_id_transaction: result.getValue(rCols[0]),
                    custrecord_abj_cost_element_mapping: {
                        value: costElemVal,
                        text: costElemTxt || costElemVal
                    },
                    custrecord_abj_account_actual_cost_poste: result.getValue(rCols[6]),
                    custrecord_abj_amount_actual_cost_in_gl: roundDecimal(amount, 2)
                });
            });
        });
        console.log('rows sv 1', rows)
        return {
            rows,
            totalAmount: roundDecimal(totalAmount, 2)
        };
    };

    const fetchWorkOrderCompletions = (subsidiary, postingPeriod, costProdType) => {
        const searchColumns = [
            search.createColumn({
                name: 'tranid',
                summary: 'GROUP',
                label: ' \tWork Order #'
            }),
            search.createColumn({
                name: 'createdfrom',
                summary: 'GROUP',
                label: 'Created From'
            }),
            search.createColumn({
                name: 'trandate',
                summary: 'GROUP',
                label: 'Date'
            }),
            search.createColumn({
                name: 'postingperiod',
                summary: 'GROUP',
                label: 'Period'
            }),
            search.createColumn({
                name: 'formulatext',
                summary: 'GROUP',
                formula: "CASE WHEN {item.cseg_item_category}='Finished Goods' THEN {item.itemid} ELSE NULL END",
                label: 'Finished Goods'
            }),
            search.createColumn({
                name: 'formulacurrency',
                summary: 'SUM',
                formula: "CASE WHEN {item.cseg_item_category}='Finished Goods' THEN {debitamount} ELSE NULL END",
                label: 'Finished Goods Value'
            }),
            search.createColumn({
                name: 'formulatext',
                summary: 'GROUP',
                formula: "CASE WHEN {item.manufacturingchargeitem}='T' THEN {item.itemid} ELSE NULL END",
                label: 'Manufacture Cost'
            }),
            search.createColumn({
                name: 'formulacurrency',
                summary: 'SUM',
                formula: "CASE WHEN {item.manufacturingchargeitem}='T' THEN {item.cost} ELSE NULL END",
                label: 'Unit Cost'
            }),
            search.createColumn({
                name: 'formulacurrency',
                summary: 'SUM',
                formula: "CASE WHEN {item.manufacturingchargeitem}='T' THEN {creditamount} ELSE NULL END",
                label: 'Cost Amount'
            }),
            search.createColumn({
                name: 'formulacurrency',
                summary: 'SUM',
                formula: "(CASE WHEN {item.manufacturingchargeitem}='T' THEN {creditamount} ELSE NULL END)/(CASE WHEN {item.manufacturingchargeitem}='T' THEN {item.cost} ELSE NULL END)",
                label: 'Total Hour'
            }),
            search.createColumn({
                name: 'expenseaccount',
                join: 'item',
                summary: 'GROUP',
                label: 'Expense/COGS Account'
            }),
            search.createColumn({
                name: 'internalid',
                summary: 'GROUP',
                label: 'Internal ID'
            })
        ];

        const workordercompletionSearchObj = search.create({
            type: 'workordercompletion',
            settings: [{ name: 'consolidationtype', value: 'ACCTTYPE' }],
            filters: [
                ['type', 'anyof', 'WOCompl'],
                'AND',
                ['posting', 'is', 'T'],
                'AND',
                [['item.cseg_item_category', 'anyof', '2'], 'OR', ['item.manufacturingchargeitem', 'is', 'T']],
                'AND',
                ['subsidiary', 'anyof', ...[].concat(subsidiary)],
                'AND',
                ['postingperiod', 'abs', postingPeriod],
                'AND',
                ['account', 'anyof', ...[].concat(costProdType)]
            ],
            columns: searchColumns
        });

        const tempRows = [];
        let totalCostAmount = 0;

        const pagedData = workordercompletionSearchObj.runPaged({ pageSize: 1000 });
        console.log('workordercompletionSearchObj result count', pagedData.count);

        pagedData.pageRanges.forEach((pageRange) => {
            const page = pagedData.fetch({ index: pageRange.index });
            page.data.forEach((result) => {
                console.log('result', result)
                const rCols = result.columns;
                const manufactureCost = cleanGroupText(result.getValue(rCols[6]));
                const unitCost = toNumber(result.getValue(rCols[7]));
                const costAmount = toNumber(result.getValue(rCols[8]));
                const totalHour = toNumber(result.getValue(rCols[9]));
                const internalId = result.getValue(rCols[11]);

                totalCostAmount += costAmount;

                tempRows.push({
                    internalId,
                    manufactureCost,
                    costAmount,
                    totalHour,
                    unitCost
                });
            });
        });

        const itemIdMap = buildItemInternalIdMap(tempRows.map((r) => r.manufactureCost));

        const rawRows = tempRows.map((row) => {
            const itemKey = row.manufactureCost;
            const manufactureCostItemId = itemKey
                ? (itemIdMap[itemKey] || itemIdMap[itemKey.toLowerCase()] || '')
                : '';

            return {
                ...row,
                manufactureCostItemId
            };
        });

        console.log('parsed woRawRows', rawRows);

        return {
            rawRows,
            totalCostAmount: roundDecimal(totalCostAmount, 2)
        };
    };

    const onClickGenerate = async () => {
        setButtonDisabled(true);

        const processingMsg = message.create({
            title: 'Processing',
            message: 'Processing Please Wait....',
            type: message.Type.INFORMATION
        });
        processingMsg.show();

        await sleep(100);

        try {
            const rec = currentRecord.get();

            const subsidiary = rec.getValue({ fieldId: 'subsidiary' });
            const postingPeriod = rec.getValue({ fieldId: 'postingperiod' });
            const costProdType = rec.getValue({ fieldId: 'custbody_abj_cost_prod_type' });

            const missingFields = [];
            if (isEmpty(subsidiary)) missingFields.push('Subsidiary');
            if (isEmpty(postingPeriod)) missingFields.push('Posting Period');
            if (isEmpty(costProdType)) missingFields.push('Cost Production Type');

            if (missingFields.length > 0) {
                message.create({
                    title: 'Warning',
                    message: `Field wajib berikut belum diisi: ${missingFields.join(', ')}.`,
                    type: message.Type.WARNING
                }).show({ duration: 7000 });
                return;
            }

            const { rows: actualCostRows, totalAmount: totalActualCostGL } = fetchActualCostTransactions(
                subsidiary,
                postingPeriod,
                costProdType
            );

            await populateSublist(rec, SUBLIST_ACTUAL_COST, actualCostRows, 40);

            rec.setValue({
                fieldId: 'custbody_abj_actual_cost_posted_in_gl',
                value: totalActualCostGL
            });

            const { rawRows: woRawRows, totalCostAmount: totalCostInCompletion } = fetchWorkOrderCompletions(
                subsidiary,
                postingPeriod,
                costProdType
            );

            rec.setValue({
                fieldId: 'custbody_abj_total_cost_in_completion',
                value: totalCostInCompletion
            });

            const costVarianceNeedAlloc = roundDecimal(totalActualCostGL - totalCostInCompletion, 2);

            rec.setValue({
                fieldId: 'custbody_abj_cost_variance_need_alloca',
                value: costVarianceNeedAlloc
            });

            const woAllocationRows = woRawRows.map((row) => {
                const proratePercentage = safeDivide(row.costAmount, totalCostInCompletion) * 100;
                console.log('row.costAmount', row.costAmount)
                console.log('totalCostInCompletion', totalCostInCompletion)
                console.log('proratePercentage', proratePercentage)
                const totalAllocatedAmount = (costVarianceNeedAlloc * proratePercentage) / 100;
                const allocatedPerUnitCost = safeDivide(totalAllocatedAmount, row.totalHour);
                const varianceAllocated = allocatedPerUnitCost + row.unitCost;

                return {
                    custrecord_abj_id_wo_completion: row.internalId,
                    custrecord_abj_manuf_cost_component: {
                        value: row.manufactureCostItemId,
                        text: row.manufactureCost
                    },
                    custrecord_abj_cost_manuf_completion: roundDecimal(row.costAmount, 2),
                    custrecord_abj_total_hour_in_prod: roundDecimal(row.totalHour, 4),
                    custrecord_abj_current_unit_cost: roundDecimal(row.unitCost, 2),
                    custrecord_abj_prorate_percentage_cost: roundDecimal(proratePercentage, 2),
                    custrecord_abj_total_allocated_amount: roundDecimal(totalAllocatedAmount, 2),
                    custrecord_abj_allocated_per_unit_cost: roundDecimal(allocatedPerUnitCost, 2),
                    custrecord_abj_variance_allocated: roundDecimal(varianceAllocated, 2)
                };
            });

            await populateSublist(rec, SUBLIST_WO_ALLOCATION, woAllocationRows, 40);

        } catch (error) {
            console.error('onClickGenerate Error:', error);
            log.error('onClickGenerate Error', error);
            message.create({
                title: 'Error',
                message: error.message || 'Terjadi kesalahan saat men-generate data.',
                type: message.Type.ERROR
            }).show({ duration: 10000 });
        } finally {
            processingMsg.hide();
            setButtonDisabled(false);
        }
    };

    const pageInit = () => {};

    return {
        pageInit,
        onClickGenerate
    };
});