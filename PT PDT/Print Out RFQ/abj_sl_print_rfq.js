/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */

define(["N/render", "N/search", "N/record", "N/log", "N/file", "N/http", "N/config", "N/format", "N/email", "N/runtime"],
function(render, search, record, log, file, http, config, format, email, runtime) {

    function escapeXmlSymbols(input) {
        if (!input || typeof input !== "string") {
            return input || "";
        }
        return input
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");
    }

    function formatTextWithBreaks(input) {
        if (!input || typeof input !== "string") {
            return "";
        }
        var escaped = escapeXmlSymbols(input);
        return escaped.replace(/\r?\n/g, "<br/>");
    }

    function sanitizeFileName(str) {
        if (!str) return "";
        return str.replace(/[^a-zA-Z0-9_\-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
    }

    function buildHeaderHtml(urlLogo, subsAddress, vendorInfo) {
        var html = "";
        html += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:10px;\">";
        html += "<tbody>";
        html += "<tr>";
        html += "<td style='width:45%'></td>";
        html += "<td style='width:5%'></td>";
        html += "<td style='width:20%'></td>";
        html += "<td style='width:30%'></td>";
        html += "</tr>";
        html += "<tr>";
        html += "<td class='tg-headerlogo' style='align:left;'><img src='" + urlLogo + "' width='20%' height='20%'></img></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='font-weight:bold; align:center;' rowspan='5'>" + subsAddress + "</td>";
        html += "<td></td>";
        html += "<td style='border:1px solid black; border-bottom:none;' colspan='2'>Kepada/To.</td>";
        html += "</tr>";

        html += "<tr style='height:20px'>";
        html += "<td></td>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none; font-weight:bold;' colspan='2'>" + escapeXmlSymbols(vendorInfo.companyName) + "</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td></td>";
        html += "<td style='border-left:1px solid black;'>Telp. / Phone</td>";
        html += "<td style='border-right:1px solid black;'>: " + escapeXmlSymbols(vendorInfo.phone) + "</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td></td>";
        html += "<td style='border-left:1px solid black;'>No. Fax. / Fax No.</td>";
        html += "<td style='border-right:1px solid black;'>: " + escapeXmlSymbols(vendorInfo.fax) + "</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td></td>";
        html += "<td style='border-left:1px solid black; border-bottom:1px solid black;'>Up. / Attn</td>";
        html += "<td style='border-right:1px solid black; border-bottom:1px solid black;'>: " + escapeXmlSymbols(vendorInfo.vendorContact) + "</td>";
        html += "</tr>";

        html += "</tbody>";
        html += "</table>";
        return html;
    }

    function buildBodyHtml(docNum, formattedDate, allDataItem, syaratKetentuan, subsName, createdBy, paktaIntegritas, qrValue) {
        var html = "";
        html += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:9px;\">";
        html += "<tbody>";

        html += "<tr>";
        html += "<td style='width:18%'></td>";
        html += "<td style='width:18%'></td>";
        html += "<td style='width:12%'></td>";
        html += "<td style='width:11%'></td>";
        html += "<td style='width:13%'></td>";
        html += "<td style='width:13%'></td>";
        html += "<td style='width:15%'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; align:center; font-weight:bold; font-size:12px' colspan='7'>SURAT PERMINTAAN HARGA (SPH) / REQUEST FOR QUOTATION (RFQ)</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none;' colspan='7'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none;' colspan='7'>Harap tawarkan kepada kami sesuai spesifikasi barang-barang tersebut dibawah ini:</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none; font-style:italic;' colspan='7'>We are pleased to invite you to quote as specification specified below and terms on reverse page</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none;' colspan='7'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border-left:1px solid black;'>No. SPH / SPH No.</td>";
        html += "<td style=''>:" + escapeXmlSymbols(docNum) + "</td>";
        html += "<td style='border-right:1px solid black;' colspan='5'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border-left:1px solid black;'>Tanggal / Date</td>";
        html += "<td style=''>:" + escapeXmlSymbols(formattedDate) + "</td>";
        html += "<td style='border-right:1px solid black;' colspan='5'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; align:center; font-weight:bold' colspan='2'>Pos / Uraian / No. Part</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; align:center; font-weight:bold'>Satuan</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; align:center; font-weight:bold'>Banyaknya</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; align:center; font-weight:bold'>Harga Satuan</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; align:center; font-weight:bold'>Total Price</td>";
        html += "<td style='border:1px solid black; border-bottom:none; align:center; font-weight:bold'>Tgl. Penyerahan</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic' colspan='2'>Item / Description / Part No. </td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>Unit</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>Quantity</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>Unit Price</td>";
        html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>Total Price</td>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none; align:center; font-style:italic'>Due date</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-right:none; border-top:none; align:center; font-weight:bold;' colspan='2'></td>";
        html += "<td style='border:1px solid black; border-right:none; border-top:none; align:center; font-weight:bold;'>Unit</td>";
        html += "<td style='border:1px solid black; border-right:none; border-top:none; align:center; font-weight:bold;'>Quantity</td>";
        html += "<td style='border:1px solid black; border-right:none; border-top:none; align:center; font-weight:bold;'>(IDR)</td>";
        html += "<td style='border:1px solid black; border-right:none; border-top:none; align:center; font-weight:bold;'>(IDR)</td>";
        html += "<td style='border:1px solid black; border-top:none; align:center; font-weight:bold;'>(in days)</td>";
        html += "</tr>";

        allDataItem.forEach(function(data) {
            html += "<tr>";
            html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic' colspan='2'>" + formatTextWithBreaks(data.itemDesc) + "</td>";
            html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>" + escapeXmlSymbols(data.unitText) + "</td>";
            html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'>" + data.qty + "</td>";
            html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'></td>";
            html += "<td style='border:1px solid black; border-right:none; border-bottom:none; border-top:none; align:center; font-style:italic'></td>";
            html += "<td style='border:1px solid black; border-bottom:none; border-top:none; align:center; font-style:italic'></td>";
            html += "</tr>";
        });

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; font-size:12px; font-weight:bold;' colspan='7'>Syarat &amp; Ketentuan penawaran harga/ <i>Terms Of Quotation</i></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none;' colspan='7'>" + syaratKetentuan + "</td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-right:none; align:center;' colspan='2'>Signed By</td>";
        html += "<td style='border:1px solid black; border-bottom:none; border-left:none;' colspan='5'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none; border-right:none; align:center;' colspan='2'>" + subsName + "</td>";
        html += "<td style='border:1px solid black; border-bottom:none; border-left:none; border-top:none;' colspan='5'></td>";
        html += "</tr>";

        // QR Code di antara subsName dan createdBy
        html += "<tr>";
        html += "<td style='border:1px solid black; border-bottom:none; border-top:none; border-right:none; align:center; padding-top:4px; padding-bottom:4px;' colspan='2'>";
        html += "<barcode codetype='qrcode' showtext='false' height='65' width='65' value='" + escapeXmlSymbols(qrValue) + "' />";
        html += "</td>";
        html += "<td style='border:1px solid black; border-bottom:none; border-left:none; border-top:none;' colspan='5'></td>";
        html += "</tr>";

        html += "<tr>";
        html += "<td style='border:1px solid black; border-top:none; border-right:none; align:center;' colspan='2'>" + escapeXmlSymbols(createdBy) + "</td>";
        html += "<td style='border:1px solid black; border-left:none; border-top:none' colspan='5'></td>";
        html += "</tr>";

        if (paktaIntegritas) {
            html += "<tr>";
            html += "<td style='font-size:12px; font-weight:bold; padding-top:8px;' colspan='7'>PAKTA INTEGRITAS / <i>INTEGRITY PACT :</i></td>";
            html += "</tr>";

            html += "<tr>";
            html += "<td colspan='7'>" + paktaIntegritas + "</td>";
            html += "</tr>";
        }

        html += "</tbody>";
        html += "</table>";
        return html;
    }

    function buildFullXml(style, headerHtml, bodyHtml, footerHtml, headerHeight) {
        var xml = '<?xml version="1.0"?>\n<!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">';
        xml += "<pdf>";
        xml += "<head>";
        xml += style;
        xml += "<macrolist>";
        xml += "<macro id=\"nlheader\">";
        xml += headerHtml;
        xml += "</macro>";
        xml += "<macro id=\"nlfooter\">";
        xml += footerHtml;
        xml += "</macro>";
        xml += "</macrolist>";
        xml += "</head>";
        xml += "<body size='A4' font-size='10' style='font-family: Tahoma,sans-serif; margin-top:5px; padding-top:5px;' header='nlheader' header-height='" + headerHeight + "' footer='nlfooter' footer-height='5%'>";
        xml += bodyHtml;
        xml += "\n</body>\n</pdf>";
        return xml;
    }

    function onRequest(context) {
        var recid = context.request.parameters.rfqid;
        var action = context.request.parameters.action;

        if (!recid) {
            return;
        }

        var rec = record.load({
            type: "requestforquote",
            id: recid
        });

        var subsId = rec.getValue('subsidiary');
        var urlLogo = '';
        var subsName = '';
        var subsAddress = '';

        if (subsId) {
            var subsidiariRec = record.load({
                type: "subsidiary",
                id: subsId,
                isDynamic: false
            });
            var logo = subsidiariRec.getValue('logo');
            if (logo) {
                var filelogo = file.load({ id: logo });
                urlLogo = filelogo.url.replace(/&/g, "&amp;");
            }
            subsName = escapeXmlSymbols(subsidiariRec.getValue('name'));
            subsAddress = formatTextWithBreaks(subsidiariRec.getValue("mainaddress_text"));
        }

        var createdBy = '';
        var createdById = '';
        var empTitle = '';

        const requestforquoteSearchObj = search.create({
            type: "requestforquote",
            settings: [{ "name": "consolidationtype", "value": "ACCTTYPE" }],
            filters: [
                ["type", "anyof", "Rfq"],
                "AND",
                ["internalid", "anyof", recid],
                "AND",
                ["mainline", "is", "T"]
            ],
            columns: [
                search.createColumn({ name: "createdby", label: "Created By" })
            ]
        });
        requestforquoteSearchObj.run().each(function(result) {
            createdBy = result.getText({ name: "createdby" }) || "";
            createdById = result.getValue({ name: "createdby" }) || "";
            return false;
        });

        if (createdById) {
            try {
                var empLookup = search.lookupFields({
                    type: search.Type.EMPLOYEE,
                    id: createdById,
                    columns: ["title"]
                });
                empTitle = empLookup.title || "";
            } catch (e) {
                log.debug("Lookup Employee Title Error", e.message);
            }
        }

        // Ambil seluruh data vendor dan lookup master vendor dalam 1 kali search
        var allDataVendor = [];
        var vendorIds = [];
        var countVendor = rec.getLineCount({ sublistId: "vendor" });

        if (countVendor > 0) {
            for (var a = 0; a < countVendor; a++) {
                var vId = rec.getSublistValue({
                    sublistId: "vendor",
                    fieldId: "vendor",
                    line: a
                });
                var vContact = rec.getSublistText({
                    sublistId: "vendor",
                    fieldId: "vendorcontact",
                    line: a
                }) || "";

                if (vId) {
                    vendorIds.push(vId);
                }

                allDataVendor.push({
                    vendorId: vId,
                    vendorContact: vContact,
                    companyName: "",
                    phone: "",
                    fax: ""
                });
            }

            if (vendorIds.length > 0) {
                var vendorMap = {};
                var vendorSearch = search.create({
                    type: search.Type.VENDOR,
                    filters: [
                        ["internalid", "anyof", vendorIds]
                    ],
                    columns: [
                        search.createColumn({ name: "companyname" }),
                        search.createColumn({ name: "entityid" }),
                        search.createColumn({ name: "phone" }),
                        search.createColumn({ name: "fax" })
                    ]
                });

                vendorSearch.run().each(function(res) {
                    var cName = res.getValue({ name: "companyname" }) || res.getValue({ name: "entityid" }) || "";
                    vendorMap[res.id] = {
                        companyName: cName,
                        phone: res.getValue({ name: "phone" }) || "",
                        fax: res.getValue({ name: "fax" }) || ""
                    };
                    return true;
                });

                allDataVendor.forEach(function(v) {
                    if (v.vendorId && vendorMap[v.vendorId]) {
                        v.companyName = vendorMap[v.vendorId].companyName;
                        v.phone = vendorMap[v.vendorId].phone;
                        v.fax = vendorMap[v.vendorId].fax;
                    }
                });
            }
        }

        // Jika tidak ada vendor, tetap 1 cetakan dengan data vendor kosong
        if (allDataVendor.length === 0) {
            allDataVendor.push({
                vendorId: "",
                vendorContact: "",
                companyName: "",
                phone: "",
                fax: ""
            });
        }

        var docNum = rec.getValue('tranid') || "";
        var tranDate = rec.getValue('trandate');
        var formattedDate = tranDate.getDate() + ' ' +
            tranDate.toLocaleString('en-US', { month: 'long' }) + ' ' +
            tranDate.getFullYear();

        var qrText = "No. SPH: " + docNum + "\n" +
                     "Tanggal: " + formattedDate + "\n" +
                     "Created By: " + createdBy + "\n" +
                     "Title: " + empTitle;

        var allDataItem = [];
        var cekLine = rec.getLineCount({ sublistId: "item" });
        if (cekLine > 0) {
            for (var i = 0; i < cekLine; i++) {
                var itemDesc = rec.getSublistValue({
                    sublistId: "item",
                    fieldId: "description",
                    line: i
                });
                var unitText = rec.getSublistValue({
                    sublistId: "item",
                    fieldId: "units_display",
                    line: i
                });
                var qty = rec.getSublistValue({
                    sublistId: "item",
                    fieldId: "custcol_abj_rfq_qty",
                    line: i
                }) || 0;

                allDataItem.push({
                    itemDesc: itemDesc,
                    unitText: unitText,
                    qty: qty
                });
            }
        }

        var syaratKetentuan = formatTextWithBreaks(rec.getValue('custbody_abj_syarat_ketentuan_penawara'));
        var paktaIntegritas = formatTextWithBreaks(rec.getValue('custbody_abj_pakta_integritas_rfq'));

        var headerHeight = '18%';
        var style = "";
        style += "<style type='text/css'>";
        style += ".tg {border-collapse:collapse; border-spacing: 0; width: 100%;}";
        style += ".tg .tg-headerlogo{align:right; border-right: none;border-left: none;border-top: none;border-bottom: none;}";
        style += ".tg .tg-headerrow{align: right;font-size:12px;}";
        style += ".tg .tg-headerrow_legalName{align: right;font-size:13px;word-break:break-all; font-weight: bold;}";
        style += ".tg .tg-headerrow_Total{align: right;font-size:16px;word-break:break-all; font-weight: bold;}";
        style += ".tg .tg-headerrow_left{align: left;font-size:12px;}";
        style += ".tg .tg-head_body{align: left;font-size:10px; border-top: 3px solid black; border-bottom: 3px solid black;}";
        style += ".tg .tg-b_body{align: left;font-size:10px; border-bottom: solid black 2px;}";
        style += ".tg .tg-f_body{align: right;font-size:14px;border-bottom: solid black 2px;}";
        style += ".tg .tg-foot{font-size:11px; color: #808080; position: absolute; bottom: 0;}";
        style += "</style>";

        var footer = "";
        footer += "<table class='tg' width='100%' style='table-layout: fixed; font-size:9px;'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:25%'></td>";
        footer += "<td style='width:25%'></td>";
        footer += "<td style='width:25%'></td>";
        footer += "<td style='width:25%'></td>";
        footer += "</tr>";
        footer += "<tr>";
        footer += "<td colspan='4' style='align:left; font-size:8.5px; color:#333333;'>*) this is a system generated approval powered by NetSuite ERP Systems</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        var bodyHtml = buildBodyHtml(
            docNum,
            formattedDate,
            allDataItem,
            syaratKetentuan,
            subsName,
            createdBy,
            paktaIntegritas,
            qrText
        );

        // Mode Download Banyak File: Render tiap vendor ke PDF Base64 dan kirim sebagai JSON
        if (action === "downloadAll") {
            var pdfList = [];
            var cleanDocNum = sanitizeFileName(docNum) || recid;

            allDataVendor.forEach(function(vendorObj, idx) {
                var headerHtml = buildHeaderHtml(urlLogo, subsAddress, vendorObj);
                var xmlString = buildFullXml(style, headerHtml, bodyHtml, footer, headerHeight);

                var pdfFile = render.xmlToPdf({
                    xmlString: xmlString
                });

                var cleanVendor = sanitizeFileName(vendorObj.companyName);
                var fileName = cleanVendor
                    ? "SPH_" + cleanDocNum + "_" + cleanVendor + ".pdf"
                    : "SPH_" + cleanDocNum + (allDataVendor.length > 1 ? "_" + (idx + 1) : "") + ".pdf";

                pdfList.push({
                    fileName: fileName,
                    base64: pdfFile.getContents()
                });
            });

            context.response.setHeader({
                name: "Content-Type",
                value: "application/json"
            });
            context.response.write(JSON.stringify({
                success: true,
                files: pdfList
            }));
            return;
        }

        // Fallback jika URL Suitelet dibuka langsung tanpa parameter action=downloadAll
        var defaultHeaderHtml = buildHeaderHtml(urlLogo, subsAddress, allDataVendor[0]);
        var defaultXml = buildFullXml(style, defaultHeaderHtml, bodyHtml, footer, headerHeight);
        context.response.renderPdf({
            xmlString: defaultXml
        });
    }

    return {
        onRequest: onRequest
    };
});