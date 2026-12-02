/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 */

define(['N/record', 'N/log'], (record, log) => {
    const afterSubmit = (context) => {
        if (context.type !== context.UserEventType.COPY && 
            context.type !== context.UserEventType.CREATE && 
            context.type !== context.UserEventType.EDIT) {
            return;
        }

        try {
            let newRec = context.newRecord;
            
            let rec = record.load({
                type: newRec.type,
                id: newRec.id,
                isDynamic: false 
            });

            let cekLineCount = rec.getLineCount({
                sublistId : "item"
            });

            let isUpdated = false;

            if (cekLineCount > 0) {
                for (let i = 0; i < cekLineCount; i++) {
                    let bomQty = rec.getSublistValue({
                        sublistId : "item",
                        fieldId : "bomquantity",
                        line : i
                    });

                    if (bomQty) {
                        rec.setSublistValue({
                            sublistId : "item",
                            fieldId : "custcol_abj_pdt_initial_qty",
                            line : i,
                            value : bomQty 
                        });
                        isUpdated = true;
                    }
                }
                
                if (isUpdated) {
                    rec.save({
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    });
                }
            }
        } catch (e) {
            log.error({ title: 'Error in afterSubmit', details: e.message });
        }
    }

    return {
        afterSubmit: afterSubmit
    };
});