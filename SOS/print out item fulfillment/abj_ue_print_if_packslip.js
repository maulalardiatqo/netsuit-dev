/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(["N/runtime", "N/log"], (runtime, log) => {
    function beforeLoad(context) {
        if (context.type === context.UserEventType.VIEW) {
            var form = context.form;
            form.addButton({
                id: 'custpage_button_print_if',
                label: "Print Item Fulfillment",
                functionName: "printIf()"
            });
            context.form.clientScriptModulePath = "SuiteScripts/abj_cs_print_if_packslip.js"
            
        
        }
}
return {
    beforeLoad: beforeLoad,
};
});