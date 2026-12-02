/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * 
 * Script ID: customscript_abj_sl_print_barcode_bin
 * Deployment ID: customdeploy_abj_sl_print_barcode_bin
 */

define(["N/record", "N/render", "N/error", "N/log"], function (record, render, error, log) {
    function onRequest(context) {
        if (context.request.method !== 'GET') {
            context.response.write({ output: 'Method not allowed. Use GET.' });
            return;
        }

        try {
            var binId = context.request.parameters.id;

            if (!binId) {
                throw error.create({
                    name: 'MISSING_PARAMETER',
                    message: 'Parameter "id" tidak ditemukan.',
                    notifyOff: false
                });
            }

            var binRecord = record.load({
                type: record.Type.BIN,
                id: binId
            });
            
            var binNumberValue = binRecord.getValue({ fieldId: 'binnumber' }) || '-';
            binNumberValue = binNumberValue.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

            // PERUBAHAN 1: Hapus height="100%" agar tabel mengikuti tinggi kontennya saja
            // Pisahkan barcode dan teks ke <tr> berbeda agar jaraknya bisa diatur presisi
            function getBinDetails(binNumber) {
                return `
                <table width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                        <td align="center">
                            <barcode bar-width="0.6" height="20" codetype="code128" showtext="false" value="${binNumber}" />
                        </td>
                    </tr>
                    <tr>
                        <td align="center" style="padding-top: 2px;">
                            <span style="font-size: 7pt; font-weight: bold; text-transform: uppercase;">BIN: ${binNumber}</span>
                        </td>
                    </tr>
                </table>`;
            }

            var style = `
            <style type="text/css">
                * { font-family: Helvetica, sans-serif; }
                table { border: none; border-collapse: collapse; margin: 0; padding: 0; }
            </style>`;

            var content = getBinDetails(binNumberValue);

            // PERUBAHAN 2: Gunakan padding atas 4mm atau 5mm untuk mendorong tabel ke tengah secara manual.
            // Format padding: "Atas Kanan Bawah Kiri"
            var pageXml = `
            <pdf>
                <head>
                    ${style}
                </head>
                <body padding="4.5mm 5mm 0mm 5mm" size="custom" width="60mm" height="30mm">
                    ${content}
                </body>
            </pdf>`;

            var xml = `<?xml version="1.0"?>
            <!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">
            <pdfset>
                ${pageXml}
            </pdfset>`;

            context.response.renderPdf({
                xmlString: xml
            });

        } catch (e) {
            log.error('Error in Print Barcode', e);
            context.response.write({ 
                output: `Gagal membuat Barcode PDF. Detail Error: <br/> ${e.message || e.toString()}` 
            });
        }
    }

    return {
        onRequest: onRequest
    };
});