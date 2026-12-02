/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 */
define(['N/url', 'N/currentRecord'], (url, currentRecord) => {
    function pageInit(context) {
        // Entry point wajib untuk Client Script
    }

    function openPrintJV(paperSize) {
        const rec = currentRecord.get();
        const id = rec.id;

        if (!id) return;

        const createPDFURL = url.resolveScript({
            scriptId: 'customscript_abj_sl_pritn_jev',
            deploymentId: 'customdeploy_abj_sl_pritn_jev',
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

    function printJVA4() {
        openPrintJV('A4');
    }

    function printJVA5() {
        openPrintJV('A5');
    }

    return {
        pageInit: pageInit,
        printJVA4: printJVA4,
        printJVA5: printJVA5
    };
});