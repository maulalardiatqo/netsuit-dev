/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */
define(["N/runtime", "N/log"], (runtime, log) => {
    function beforeLoad(context) {
        if (context.type === context.UserEventType.VIEW) {
            const form = context.form;

            form.addButton({
                id: 'custpage_button_print_jv_a4',
                label: 'Print Deposit Voucher A4',
                functionName: 'printDVA4()'
            });

            form.addButton({
                id: 'custpage_button_print_jv_a5',
                label: 'Print Deposit Voucher A5',
                functionName: 'printDVA5()'
            });

            form.clientScriptModulePath = 'SuiteScripts/abj_cs_print_dv.js';
        }
    }

    return {
        beforeLoad: beforeLoad
    };
});