/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(["N/log", "N/record", "N/search"], (log, record, search) => {

    const beforeLoad = (context) => {
        if (context.type === context.UserEventType.CREATE || context.type === context.UserEventType.EDIT) {
            const form = context.form;
            form.addButton({
                id: 'custpage_btn_generate_data',
                label: 'Generate Data',
                functionName: 'onClickGenerate()'
            });
            form.clientScriptModulePath = 'SuiteScripts/abj_cs_generate_manuf_cost.js';
        }
    };

     return {
        beforeLoad : beforeLoad
    };
});