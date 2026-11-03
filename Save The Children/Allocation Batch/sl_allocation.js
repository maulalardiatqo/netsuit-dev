/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 */
define(['N/ui/serverWidget', 'N/query', 'N/format', 'N/record'], 
function(serverWidget, query, format, record) {

    function onRequest(context) {
        let action = context.request.parameters.custparam_action;
        
        if (action === 'get_data') {
            let nextDate = context.request.parameters.custparam_nextdate;
            try {
                let sql = `SELECT id, name, frequency, nextdate FROM allocationschedule`;
                let params = [];
                if (nextDate) {
                    sql += ` WHERE nextdate = ?`;
                    params.push(nextDate); 
                }
                let queryResults = query.runSuiteQL({ query: sql, params: params }).asMappedResults();
                context.response.write(JSON.stringify({ status: 'success', data: queryResults }));
            } catch (e) {
                context.response.write(JSON.stringify({ status: 'error', message: e.message }));
            }
            return;
        }

        if (action === 'validate_batch') {
            let sourceAccount = context.request.parameters.custparam_sourceaccount;
            let batchData = JSON.parse(context.request.parameters.custparam_batchdata || '[]');
            let resultData = [];

            try {
                for (let i = 0; i < batchData.length; i++) {
                    let row = batchData[i];
                    try {
                        let allocRec = record.load({ type: 'allocationschedule', id: row.id });
                        let isInactive = allocRec.getValue({ fieldId: 'inactive' });
                        
                        if (isInactive === true || isInactive === 'T') continue;

                        let lineCount = allocRec.getLineCount({ sublistId: 'allocationsource' });
                        let isMatch = false;

                        for (let j = 0; j < lineCount; j++) {
                            if (allocRec.getSublistValue({ sublistId: 'allocationsource', fieldId: 'account', line: j }) == sourceAccount) {
                                isMatch = true;
                                break;
                            }
                        }

                        if (isMatch) {
                            resultData.push({
                                id: row.id,
                                name: row.name || '-',
                                frequency: row.frequency || '-',
                                nextdate: row.nextdate || ''
                            });
                        }
                    } catch (err) {
                        log.error('Load Error ID: ' + row.id, err.message);
                    }
                }
                context.response.write(JSON.stringify({ status: 'success', data: resultData }));
            } catch (e) {
                context.response.write(JSON.stringify({ status: 'error', message: e.message }));
            }
            return;
        }

        if (context.request.method === 'GET') {
            let form = serverWidget.createForm({ title: 'Allocation Batch Bulk' });
            form.clientScriptModulePath = 'SuiteScripts/abj_cs_allocation_batch.js'; 

            let accountField = form.addField({ id: 'custpage_source_account', type: serverWidget.FieldType.SELECT, source: 'account', label: 'Source Account' });
            accountField.isMandatory = true; 

            let nextDateField = form.addField({ id: 'custpage_next_date', type: serverWidget.FieldType.DATE, label: 'Next Date' });
            let endOfMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0);
            nextDateField.defaultValue = format.format({ value: endOfMonth, type: format.Type.DATE });

            let selectAllField = form.addField({ id: 'custpage_select_all', type: serverWidget.FieldType.CHECKBOX, label: 'Select All' });
            selectAllField.defaultValue = 'T';

            form.addButton({ id: 'custpage_btn_process', label: 'Process / Create JE', functionName: 'onProcess' });
            form.addButton({ id: 'custpage_btn_search', label: 'Search', functionName: 'onSearch' });
            form.addButton({ id: 'custpage_btn_reset', label: 'Reset', functionName: 'onReset' });

            let sublist = form.addSublist({ id: 'custpage_alloc_list', type: serverWidget.SublistType.INLINEEDITOR, label: 'Allocation Schedules' });
            sublist.addField({ id: 'custpage_select', type: serverWidget.FieldType.CHECKBOX, label: 'Select' });
            sublist.addField({ id: 'custpage_internalid', type: serverWidget.FieldType.TEXT, label: 'Internal ID' }).updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
            sublist.addField({ id: 'custpage_name', type: serverWidget.FieldType.TEXT, label: 'Name' }).updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });
            sublist.addField({ id: 'custpage_frequency', type: serverWidget.FieldType.TEXT, label: 'Frequency' }).updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });
            sublist.addField({ id: 'custpage_nextdate', type: serverWidget.FieldType.DATE, label: 'Next Date' }).updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });
            sublist.addField({ id: 'custpage_status', type: serverWidget.FieldType.TEXT, label: 'Process Status' }).updateDisplayType({ displayType: serverWidget.FieldDisplayType.DISABLED });

            context.response.writePage(form);
        }
    }

    return { onRequest: onRequest };
});