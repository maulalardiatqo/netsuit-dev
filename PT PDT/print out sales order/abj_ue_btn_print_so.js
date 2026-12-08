/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(["N/runtime", "N/log"], (runtime, log) => {
    function beforeLoad(context) {
        if (context.type === context.UserEventType.VIEW) {
            var form = context.form;
            var rec = context.newRecord;
            var cektype = rec.getValue('cseg_pdt_sales_segm');
            log.debug('cektype', cektype)
            var status = rec.getValue('status');
            if(status == 'Billed' || status == 'Pending Fulfillment' || status == 'Pending Billing/Partially Fulfilled' || status == 'Partially Fulfilled'){
                if(cektype && cektype == '1'){
                    form.addButton({
                        id: 'custpage_button_print_so_expert',
                        label: "Print Proforma Invoice",
                        functionName: "printPDFexp()"
                    });
                }else{
                    form.addButton({
                        id: 'custpage_button_print_so_local',
                        label: "Print Proforma Invoice",
                        functionName: "printPDFLocal()"
                    });
                }
            }
            
            
            context.form.clientScriptModulePath = "SuiteScripts/abj_cs_print_so.js"
            
        
        }
}
return {
    beforeLoad: beforeLoad,
};
});