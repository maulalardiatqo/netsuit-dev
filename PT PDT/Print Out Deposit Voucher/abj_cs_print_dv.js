/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 */
define(['N/url', 'N/currentRecord'], (url, currentRecord) => {
    function pageInit(context) {
        // Entry point wajib untuk Client Script
    }

    function openPrintDV(paperSize) {
        const rec = currentRecord.get();
        const id = rec.id;

        if (!id) return;

        const createPDFURL = url.resolveScript({
            scriptId: 'customscript_abj_sl_print_dv',
            deploymentId: 'customdeploy_abj_sl_print_dv',
            returnExternalUrl: false,
            params: {
                recId: id,
                size: paperSize
            }
        });

        if (createPDFURL) {
            window.open(createPDFURL, '_blank');
        }
    }

    function printDVA4() {
        openPrintDV('A4');
    }

    function printDVA5() {
        openPrintDV('A5');
    }

    return {
        pageInit: pageInit,
        printDVA4: printDVA4,
        printDVA5: printDVA5
    };
});