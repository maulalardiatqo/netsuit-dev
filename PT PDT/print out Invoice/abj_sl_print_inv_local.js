/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */
define([
    'N/record',
    'N/render',
    'N/file',
    'N/log',
    'N/url',
    'N/search',
    'N/runtime',
    'N/format'
], function (record, render, file, log, url, search, runtime, format) {

    // =========================================================
    // HELPER FUNCTIONS 
    // =========================================================

    // =========================================================
    // HELPER FUNCTIONS 
    // =========================================================
    function getEmpData(empId) {
        var empName = "";
        var urlTTD = "";

        if (empId) {
            var recEmp = record.load({
                type: "employee",
                id: empId
            });

            empName = recEmp.getValue("nameorig") || recEmp.getValue("firstname") || "";

            var empSignature = recEmp.getValue("custentity_pdt_sign_image");
            if (empSignature) {
                try {
                    var fileTTD = file.load({
                        id: empSignature
                    });

                    // 1. Ambil konten file gambar 
                    // (NetSuite otomatis me-return Base64 string untuk tipe file gambar)
                    var base64Img = fileTTD.getContents();

                    // 2. Deteksi tipe MIME gambar (PNG atau JPG)
                    var mimeType = 'image/png'; // Default PNG
                    if (fileTTD.fileType === file.Type.JPGIMAGE) {
                        mimeType = 'image/jpeg';
                    }

                    // 3. Format menjadi Data URI Base64 
                    // (Bypass semua masalah URL, Ampersand, dan Login)
                    urlTTD = 'data:' + mimeType + ';base64,' + base64Img;

                } catch (e) {
                    log.error('Error Loading Signature Image', e);
                }
            }
        }

        return {
            empName: empName,
            urlTTD: urlTTD
        };
    }

    function escapeXmlSymbols(input) {
        if (input === null || input === undefined || input === '') return '';
        var strValue = String(input);

        if (strValue.indexOf('<b>') > -1 || strValue.indexOf('<br') > -1 || strValue.indexOf('&nbsp;') > -1) {
            strValue = strValue.replace(/&(?!amp;|lt;|gt;|quot;|apos;|nbsp;|#\d+;)/g, '&amp;');
            return strValue;
        }

        return strValue
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    function formatTextBreak(text) {
        if (!text) return '';
        return escapeXmlSymbols(text).replace(/\r?\n/g, '<br/>');
    }

    function formatNumber(num) {
        if (!num) return '0.00';
        var parsed = parseFloat(num);
        if (isNaN(parsed)) return num;
        return parsed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function convertToWords(n) {
        var string = n.toString();
        var parts = string.split('.');
        var intPart = parseInt(parts[0], 10) || 0;
        var decPart = parseInt(parts[1], 10) || 0;

        var units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
        var tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
        var scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];

        if (intPart === 0) return 'Zero';

        var str = intPart.toString();
        var start = str.length;
        var chunks = [];
        while (start > 0) {
            var end = start;
            chunks.push(str.slice((start = Math.max(0, start - 3)), end));
        }

        var wordsList = [];
        for (var i = 0; i < chunks.length; i++) {
            var chunk = parseInt(chunks[i]);
            if (chunk) {
                var ints = chunks[i].split('').reverse().map(parseFloat);
                if (ints[1] === 1) { ints[0] += 10; }
                if (scales[i]) { wordsList.push(scales[i]); }
                if (units[ints[0]]) { wordsList.push(units[ints[0]]); }
                if (tens[ints[1]]) { wordsList.push(tens[ints[1]]); }
                if (units[ints[2]]) { wordsList.push(units[ints[2]] + ' Hundred'); }
            }
        }
        var finalWords = wordsList.reverse().join(' ').replace(/\s+/g, ' ').trim();

        if (decPart > 0) {
            var paddedDec = parts[1].length === 1 ? parts[1] + '0' : parts[1].substring(0, 2);
            finalWords += ' And ' + paddedDec + '/100';
        }
        return finalWords;
    }

    //by kurnia
    function getAllItem() {
        var allItem = {};
        var searchItem = search.create({
            type: 'item',
            filters: [],
            columns: [
                search.createColumn({ name: 'internalid' }),
                search.createColumn({ name: 'itemid' }),
                search.createColumn({ name: 'custitem_pdt_item_delivery' })
            ]
        });
        var pagedResults = searchItem.runPaged({ pageSize: 1000 });

        pagedResults.pageRanges.forEach(function (pageRange) {
            var page = pagedResults.fetch({ index: pageRange.index });
            page.data.forEach(function (result) {
                var internalId = result.getValue({ name: 'internalid' });

                allItem[internalId] = {
                    itemId: result.getValue({ name: 'itemid' }),
                    itemDelivery: result.getValue({ name: 'custitem_pdt_item_delivery' })
                };
            });
        });

        return allItem;
    }
    //

    // =========================================================
    // MAIN REQUEST
    // =========================================================
    function onRequest(context) {
        var response = context.response;
        var request = context.request;

        try {
            var recId = request.parameters.recId || request.parameters.sys_id || request.parameters.id;
            if (!recId) {
                response.write('Error: Record ID is missing.');
                return;
            }

            var soRec = record.load({
                type: record.Type.INVOICE,
                id: recId
            });

            // =========================================================
            // EXTRACT DATA FROM RECORD
            // =========================================================
            var subsId = soRec.getValue({ fieldId: 'subsidiary' });
            var companyName = '';
            var companyAddress = '';
            var companyWebsite = '';
            var logoHtml = '';
            var isoLogo1
            var isoLogo2
            var isoLogo3
            var isoLogo4
            var isoLogo5
            var isoLogo1Url = ''
            var isoLogo2Url = ''
            var isoLogo3Url = ''
            var isoLogo4Url = ''
            var isoLogo5Url = ''

            if (subsId) {
                var subsRec = record.load({ type: record.Type.SUBSIDIARY, id: subsId });
                companyName = subsRec.getValue({ fieldId: 'name' }) || subsRec.getValue({ fieldId: 'legalname' }) || '';

                var addressRec = subsRec.getSubrecord({ fieldId: 'mainaddress' });
                if (addressRec) {
                    companyAddress = addressRec.getValue({ fieldId: 'addrtext' }) || '';
                } else {
                    companyAddress = subsRec.getValue({ fieldId: 'mainaddress_text' }) || '';
                }
                companyWebsite = subsRec.getValue('url')

                var logoId = subsRec.getValue({ fieldId: 'logo' });
                if (logoId) {
                    var fileObj = file.load({ id: logoId });
                    var safeLogoUrl = fileObj.url.replace(/&/g, '&amp;').replace(/&amp;amp;/g, '&amp;');
                    logoHtml = "<img src='" + safeLogoUrl + "' style='width: 18%; height: 18%; vertical-align:middle' />";
                } else {
                    logoHtml = "<div style='font-size:12px;font-weight:bold;'><span style='color:#1F4E79'>&#9679;</span><span style='color:#1F4E79'>&#9670;</span><span style='color:#1F4E79'> " + escapeXmlSymbols(companyName) + "</span></div>";
                }

                //by kurnia
                isoLogo1 = subsRec.getValue({ fieldId: 'custrecord_pdt_iso_logo1' });
                isoLogo2 = subsRec.getValue({ fieldId: 'custrecord_pdt_iso_logo2' });
                isoLogo3 = subsRec.getValue({ fieldId: 'custrecord_pdt_iso_logo3' });
                isoLogo4 = subsRec.getValue({ fieldId: 'custrecord_pdt_iso_logo4' });
                isoLogo5 = subsRec.getValue({ fieldId: 'custrecord_pdt_iso_logo5' });
                if (isoLogo1) {
                    isoLogo1Url = file.load({ id: isoLogo1 }).url || '';
                }
                if (isoLogo2) {
                    isoLogo2Url = file.load({ id: isoLogo2 }).url || '';
                }
                if (isoLogo3) {
                    isoLogo3Url = file.load({ id: isoLogo3 }).url || '';
                }
                if (isoLogo4) {
                    isoLogo4Url = file.load({ id: isoLogo4 }).url || '';
                }
                if (isoLogo5) {
                    isoLogo5Url = file.load({ id: isoLogo5 }).url || '';
                }
                //
            }

            var invoiceDate = soRec.getText({ fieldId: 'trandate' }) || soRec.getValue({ fieldId: 'trandate' }) || '';
            var poScNo = soRec.getValue({ fieldId: 'otherrefnum' }) || '';
            var invoiceNo = soRec.getValue({ fieldId: 'tranid' }) || '';
            var incoterms = soRec.getValue({ fieldId: 'custbody_pdt_term_fob' }) || '';
            var paymentTerms = soRec.getText('terms') || '';
            log.debug('paymentTerms', paymentTerms)
            var shipmentSchedule = soRec.getValue({ fieldId: 'custbody_pdt_shipment_schedule' }) || '';
            var currency = soRec.getText({ fieldId: 'currency' }) || '';
            var shipVia = soRec.getText({ fieldId: 'custbody_pdt_ship_via' }) || '';
            var shipDate = soRec.getText({ fieldId: 'shipdate' }) || '';

            // var subTotal = soRec.getValue({ fieldId: 'subtotal' }) || 0;
            //by kurnia
            var subTotal = 0
            //
            var taxTotal = soRec.getValue({ fieldId: 'taxtotal' }) || 0;

            var billToAddress = soRec.getValue({ fieldId: 'billaddress' }) || '';
            var shipToAddress = soRec.getValue({ fieldId: 'shipaddress' }) || '';

            var total = soRec.getValue({ fieldId: 'total' }) || 0;
            var words = convertToWords(total);

            // EXTRACT CATATAN DAN INFO BANK
            var descriptionNotes = soRec.getValue({ fieldId: 'custbody_pdt_notes' }) || '';
            var bankAccNo = soRec.getValue({ fieldId: 'custbody_pdt_trx_bank_account_number' }) || '';
            var bankName = soRec.getValue({ fieldId: 'custbody_pdt_trx_bank_account_name' }) || '';
            var bankAddress = soRec.getValue({ fieldId: 'custbody_pdt_trx_bank_account_address' }) || '';
            var bankSwift = soRec.getValue({ fieldId: 'custbody_pdt_trx_bank_account_swift_co' }) || '';

            // =========================================================
            // PENGAMBILAN TANDA TANGAN (Menggunakan Helper)
            // =========================================================
            // var authBy = soRec.getValue({ fieldId: 'custbody_pdt_authorized_by' }) || '';
            // var ttdData = getEmpData(authBy);

            // var empName = ttdData.empName || '';
            // var ttdHtml = '';

            // if (ttdData.urlTTD) {
            //     // Gunakan atribut height standar HTML untuk proporsi sempurna di BFO
            //     ttdHtml = "<img src='" + ttdData.urlTTD + "' style='width: 140px; height: 65px; object-fit: contain;' />";
            // }

            // =========================================================
            // BUILD HTML VARIABLES
            // =========================================================
            var xml = "";
            var header = "";
            var body = "";
            var footer = "";
            var style = "";
            var headerHeight = "63mm";
            var footerHeight = "20mm";

            style += "<style type='text/css'>";
            style += "*{padding : 0; margin:0;}";
            style += "body { font-family: Helvetica, Arial, sans-serif; font-size: 10px; color: #000000; padding-left:5px; padding-right:5px;}";
            style += ".tg {border-collapse:collapse; border-spacing: 0; width: 100%;}";
            style += "</style>";

            // ---------------------------------------------------------
            // HEADER MACRO
            // ---------------------------------------------------------
            body += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:10px;\">";
            body += "<tbody>";

            body += "<tr>";
            body += "<td style='width:25%;'></td>";
            body += "<td style='width:38%;'></td>";
            // body += "<td style='width:5%;'></td>";
            body += "<td style='width:37%;'></td>";
            body += "</tr>";

            body += "<tr>";
            body += "<td style='vertical-align:middle;'>" + logoHtml + "</td>";
            body += "<td valign='top' style='padding: 0;'>";
            body += "<table style=''>";
            body += "<tr>";
            body += "<td style='font-size: 12px; font-weight: bold;'><p>" + escapeXmlSymbols(companyName) + "</p></td>";
            body += "</tr>";

            // Baris 2 untuk Company Address
            body += "<tr>";
            body += "<td style='font-size: 10px;'><p>" + formatTextBreak(companyAddress) + "</p></td>";
            body += "</tr>";

            // Menutup tabel bersarang
            body += "</table>";

            body += "</td>";
            // body += "<td></td>";
            //by kurnia
            body += '<td style="align: right; vertical-align: top; white-space: nowrap;">';
            if (isoLogo1Url) {
                body += '<img src="' + escapeXmlSymbols(isoLogo1Url) + '" width="7%" height="7%" style="margin-left: 2px; display: inline; vertical-align:middle;" />';
            }
            if (isoLogo2Url) {
                body += '<img src="' + escapeXmlSymbols(isoLogo2Url) + '" width="7%" height="7%" style="margin-left: 2px; display: inline; vertical-align:middle;" />';
            }
            if (isoLogo3Url) {
                body += '<img src="' + escapeXmlSymbols(isoLogo3Url) + '" width="7%" height="7%" style="margin-left: 2px; display: inline; vertical-align:middle;" />';
            }
            if (isoLogo4Url) {
                body += '<img src="' + escapeXmlSymbols(isoLogo4Url) + '" width="7%" height="7%" style="margin-left: 2px; display: inline; vertical-align:middle;" />';
            }
            if (isoLogo5Url) {
                body += '<img src="' + escapeXmlSymbols(isoLogo5Url) + '" width="7%" height="7%" style="margin-left: 2px; display: inline; vertical-align:middle;" />';
            }
            body += '</td>'
            //
            body += "</tr>";
            // body += "<tr>";
            // body += "<td colspan='3' valign='bottom' align='center' style='font-size: 22px; font-weight: bold; padding-bottom: 2px; padding-top: 20px;'>COMMERCIAL INVOICE</td>";
            // body += "</tr>";
            body += "</tbody>";
            body += "</table>";

            body += "<p align='center' style='font-size: 22px; font-weight: bold;'>COMMERCIAL INVOICE</p>";

            body += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:10px; margin-top:6px;\">";
            body += "<tbody>";
            body += "<tr><td style='width:10%;'></td><td style='width:2%;'></td><td style='width:38%;'></td><td style='width:4%;'></td><td style='width:23%;'></td><td style='width:23%;'></td></tr>";

            body += "<tr>";
            body += "<td valign='top' style='padding-top:4px;'>Bill To</td><td valign='top' style='padding-top:4px;'>:</td>";
            body += "<td valign='top' style='border: 1px solid #000000; padding: 4px;' rowspan='2'>" + formatTextBreak(billToAddress) + "</td>";
            body += "<td></td>";
            body += "<td style='border: 1px solid #000000; padding: 3px;'><b>Invoice Date</b><br/>" + escapeXmlSymbols(invoiceDate) + "</td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-left:none;'><b>Invoice No.</b><br/>" + escapeXmlSymbols(invoiceNo) + "</td>";
            body += "</tr>";

            body += "<tr><td></td><td></td><td></td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-top:none;'><b>Terms FOB</b><br/>" + escapeXmlSymbols(incoterms) + "</td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-top:none; border-left:none;'><b>Terms of Payment</b><br/>"+escapeXmlSymbols(paymentTerms)+"</td></tr>";

            body += "<tr><td colspan='6' style='height:4px;'></td></tr>";

            body += "<tr>";
            body += "<td valign='top' style='padding-top:4px;'>Ship To</td><td valign='top' style='padding-top:4px;'>:</td>";
            body += "<td valign='top' style='border: 1px solid #000000; padding: 4px;' rowspan='2'>" + formatTextBreak(shipToAddress) + "</td>";
            body += "<td></td>";
            body += "<td style='border: 1px solid #000000; padding: 3px;'><b>Ship Via</b><br/>" + escapeXmlSymbols(shipVia) + "</td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-left:none;'><b>Ship Date</b><br/>" + escapeXmlSymbols(shipDate) + "</td>";
            body += "</tr>";

            body += "<tr><td></td><td></td><td></td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-top:none;'><b>PO No.</b><br/>" + escapeXmlSymbols(poScNo) + "</td>";
            body += "<td style='border: 1px solid #000000; padding: 3px; border-top:none; border-left:none;'><b>Currency</b><br/>" + escapeXmlSymbols(currency) + "</td></tr>";
            body += "</tbody>";
            body += "</table>";

            // ---------------------------------------------------------
            // BODY MACRO
            // ---------------------------------------------------------
            body += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:10px; margin-top:8px;\">";
            body += "<tbody>";
            body += "<tr><td style='width:8%;'></td><td style='width:37%;'></td><td style='width:12%;'></td><td style='width:11%;'></td><td style='width:15%;'></td><td style='width:17%;'></td></tr>";

            body += "<tr style='height: 25px;'>";
            body += "<td style='border: 1px solid #000000; font-weight:bold; align:center; padding: 6px 2px;'>Item</td>";
            body += "<td style='border: 1px solid #000000; border-left:none; font-weight:bold; align:center; padding: 6px 2px;'>Item Description</td>";
            body += "<td style='border: 1px solid #000000; border-left:none; font-weight:bold; align:center; padding: 6px 2px;'>Qty</td>";
            body += "<td style='border: 1px solid #000000; border-left:none; font-weight:bold; align:center; padding: 6px 2px;'>Unit</td>";
            body += "<td style='border: 1px solid #000000; border-left:none; font-weight:bold; align:center; padding: 6px 2px;'>Unit Price</td>";
            body += "<td style='border: 1px solid #000000; border-left:none; font-weight:bold; align:center; padding: 6px 2px;'>Amount</td>";
            body += "</tr>";

            //by kurnia
            var allItemDetails = getAllItem()
            var deliveryAmount = 0
            //
            var lineCount = soRec.getLineCount({ sublistId: 'item' });
            for (var i = 0; i < lineCount; i++) {
                var itemId = soRec.getSublistValue({ sublistId: 'item', fieldId: 'item', line: i })
                var itemName = soRec.getSublistText({ sublistId: 'item', fieldId: 'item', line: i }) || '';
                var itemDesc = soRec.getSublistValue({ sublistId: 'item', fieldId: 'description', line: i }) || '';

                var descriptionBlock = '';
                //by kurnia
                if (itemDesc) {
                    descriptionBlock += escapeXmlSymbols(itemDesc)
                } else {
                    descriptionBlock += escapeXmlSymbols(itemName)
                }
                //

                var qty = soRec.getSublistValue({ sublistId: 'item', fieldId: 'quantity', line: i }) || 0;
                var unit = soRec.getSublistText({ sublistId: 'item', fieldId: 'units', line: i }) || '';
                var rate = soRec.getSublistValue({ sublistId: 'item', fieldId: 'rate', line: i }) || 0;
                var amount = soRec.getSublistValue({ sublistId: 'item', fieldId: 'amount', line: i }) || 0;

                //by kurnia
                if (allItemDetails[itemId].itemDelivery == true) {
                    deliveryAmount += parseFloat(amount)
                    //
                } else {
                    body += "<tr style='height: 20px;'>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; align:center; padding: 4px;'>" + (i + 1) + "</td>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; border-left:none; padding: 4px;'>" + descriptionBlock + "</td>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; border-left:none; align:center; padding: 4px;'>" + formatNumber(qty) + "</td>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; border-left:none; align:center; padding: 4px;'>" + escapeXmlSymbols(unit) + "</td>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; border-left:none; align:center; padding: 4px;'>" + formatNumber(rate) + "</td>";
                    body += "<td valign='top' style='border: 1px solid #000000; border-top:none; border-bottom:none; border-left:none; align:center; padding: 4px;'>" + formatNumber(amount) + "</td>";
                    body += "</tr>";

                    subTotal += parseFloat(amount)
                }
            }

            var baseFillerHeight = 100; //110 awal
            var estimatedRowHeightInMm = 10;
            var dynamicFillerHeight = baseFillerHeight - (lineCount * estimatedRowHeightInMm);

            if (dynamicFillerHeight < 0) {
                dynamicFillerHeight = 0;
            }

            if (dynamicFillerHeight > 0) {
                body += "<tr class='item-filler' style='height: " + dynamicFillerHeight + "mm;'>";
                body += "<td style='border: 1px solid #000000; border-top:none;'></td>";
                body += "<td style='border: 1px solid #000000; border-top:none; border-left:none;'></td>";
                body += "<td style='border: 1px solid #000000; border-top:none; border-left:none;'></td>";
                body += "<td style='border: 1px solid #000000; border-top:none; border-left:none;'></td>";
                body += "<td style='border: 1px solid #000000; border-top:none; border-left:none;'></td>";
                body += "<td style='border: 1px solid #000000; border-top:none; border-left:none;'></td>";
                body += "</tr>";
            }
            body += "</tbody>";
            body += "</table>";

            // TOTALS TABLE
            body += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:10px; margin-top:4px;\">";
            body += "<tbody>";
            body += "<tr><td style='width:8%;'></td><td style='width:57%;'></td><td style='width:5%;'></td><td style='width:15%;'></td><td style='width:15%;'></td></tr>";

            body += "<tr>";
            body += "<td valign='top' style='padding-top: 5px;'>Say :</td>";
            body += "<td valign='top' rowspan='2' style='border: 1px solid #000000; font-weight:bold; padding: 7px 10px;'>" + escapeXmlSymbols(words) + " " + escapeXmlSymbols(currency) + "</td>";
            body += "<td></td>";
            body += "<td valign='middle' style='border: 1px solid #000000; padding: 5px;'>Subtotal</td>";
            body += "<td valign='middle' align='right' style='border: 1px solid #000000; border-left:none; padding: 5px;'>" + formatNumber(subTotal) + "</td>";
            body += "</tr>";

            body += "<tr><td></td><td></td>";
            body += "<td valign='middle' style='border: 1px solid #000000; border-top:none; padding: 5px;'>PPN</td>";
            body += "<td valign='middle' align='right' style='border: 1px solid #000000; border-left:none; border-top:none; padding: 5px;'>" + formatNumber(taxTotal) + "</td></tr>";

            body += "<tr><td></td><td rowspan='2'></td><td></td>";
            body += "<td valign='middle' style='border: 1px solid #000000; border-top:none; padding: 5px;'>Delivery</td>";
            body += "<td valign='middle' align='right' style='border: 1px solid #000000; border-left:none; border-top:none; padding: 5px;'>" + formatNumber(deliveryAmount) + "</td></tr>";

            body += "<tr><td></td><td></td>";
            body += "<td valign='middle' style='border: 1px solid #000000; border-top:none; font-weight:bold; padding: 5px;'>Total Invoice</td>";
            body += "<td valign='middle' align='center' style='border: 1px solid #000000; border-left:none; border-top:none; font-weight:bold; padding: 5px;'>" + formatNumber(total) + "</td></tr>";

            body += "</tbody>";
            body += "</table>";

            // ---------------------------------------------------------
            // FOOTER MACRO
            // ---------------------------------------------------------
            var finalNotes = formatTextBreak(descriptionNotes);

            if (bankAccNo || bankName || bankAddress || bankSwift) {
                finalNotes += '<br/><br/><b>Payment shall be remitted to below designated bank account:</b>';
                finalNotes += '<table cellpadding="0" cellspacing="0" style="width:100%; font-size:10px; margin-top:3px; line-height: 11px;">';
                if (bankAccNo) finalNotes += "<tr><td style='width:100px;'>Bank account number:</td><td>" + escapeXmlSymbols(bankAccNo) + "</td></tr>";
                if (bankName) finalNotes += "<tr><td>Bank name:</td><td>" + escapeXmlSymbols(bankName) + "</td></tr>";
                if (bankAddress) finalNotes += "<tr><td valign='top'>Bank address:</td><td>" + formatTextBreak(bankAddress) + "</td></tr>";
                if (bankSwift) finalNotes += "<tr><td>Swift code:</td><td>" + escapeXmlSymbols(bankSwift) + "</td></tr>";
                finalNotes += "</table>";
            }

            body += "<table class='tg' width=\"100%\" style=\"table-layout:fixed; font-size:8px; margin-top:30px;\">";
            body += "<tbody>";
            body += "<tr><td style='width:60%;'></td><td style='width:5%;'></td><td style='width:35%;'></td></tr>";

            body += "<tr>";
            body += "<td valign='top' style='padding-top: 10px;'>";
            body += "    <div style='border: 1px solid #000000; border-radius: 6px; padding: 5px 8px 8px 8px; width: 100%; min-height: 80px;'>";
            body += "        <p style='margin-top: -13px; margin-left: 5px; margin-bottom: 0;'>";
            body += "            <span style='background-color: #ffffff; padding: 0 5px; font-size: 10px;'>Description:</span>";
            body += "        </p>";
            body += "        <table width='100%' cellpadding='0' cellspacing='0' style='margin-top: 10px;'>";
            body += "            <tr><td style='line-height: 11px; font-size: 10px;'>" + finalNotes + "</td></tr>";
            body += "        </table>";
            body += "    </div>";
            body += "</td>";
            body += "<td></td>";

            // RENDER TANDA TANGAN
            body += "<td valign='top' align='center'>";
            body += "    <table width='100%' cellpadding='0' style='margin-left:70px;'>";
            body += "        <tr><td align='center' style='font-size:10px; font-weight:bold; padding-top:4px;'>Authorized By,</td></tr>";

            // if (ttdHtml) {
            //     body += "        <tr><td align='center' style='height:95px; vertical-align:middle;'>" + ttdHtml + "</td></tr>";
            // } else {
            body += "        <tr><td align='center' style='height:95px;'></td></tr>";
            // }

            var authorizedBy = soRec.getText('custbody_pdt_authorized_by')
            body += "        <tr><td align='center' style='font-size:10px; font-weight:bold;'>" + escapeXmlSymbols(authorizedBy) + "</td></tr>";
            body += "    </table>";
            body += "</td>";
            body += "</tr>";
            body += "</tbody>";
            body += "</table>";

            //by kurnia
            const currentDate = new Date();
            var printedDateTime = '';
            var printDateTime = soRec.getValue('custbody_abj_pdt_print_date_time')
            var currentUser = runtime.getCurrentUser();
            var currentUserRole = search.lookupFields({
                type: search.Type.ROLE,
                id: currentUser.role,
                columns: ['name']
            }).name || '';
            if (printDateTime === true || printDateTime === 'T') {
                var userDateTime = format.format({
                    value: currentDate,
                    type: format.Type.DATETIME
                });
                printedDateTime = 'Printed By ' + escapeXmlSymbols(currentUserRole) + ' ' + userDateTime
            }

            var representativeOffice = soRec.getValue('custbody_pdt_representative_office')
            // footer += "<div style=\"align:right; font-size:8px; font-family: Helvetica;\">Page <pagenumber/> of <totalpages/></div>";
            // footer += "<div style='font-size:7px; align:right; font-style:italic;'><p>" + printedDateTime + "</p></div>"
            footer += "<table width='100%' cellpadding='0' cellspacing='0' style='font-family:Helvetica; font-size:7px;'>";
            footer += "<tr>";
            footer += "<td width='60%' valign='bottom'>";
            footer += "  <table width='100%' cellpadding='7' cellspacing='0' style='padding-right:10mm;'><tr>";
            footer += "    <td width='50%' valign='top'><b style='color: #3650A1;'>Head Office & Factory:</b><br/>" + formatTextBreak(companyAddress) + "<br/>" + formatTextBreak(companyWebsite) + "</td>";
            footer += "    <td width='50%' valign='top'><b style='color: #3650A1;'>Group Head Office:</b><br/>" + formatTextBreak(representativeOffice) + "</td>";
            footer += "  </tr></table>";
            footer += "</td>";
            footer += "<td width='40%' align='right' valign='bottom'>";
            footer += "  <div>Page <pagenumber/> of <totalpages/></div>";
            footer += "</td>";
            footer += "</tr>";
            footer += "<tr>";
            footer += " <td colspan='2' style='align:right;'><p style='font-size:7px; font-style:italic; padding-right:4mm;'>" + printedDateTime + "</p></td>";
            footer += "</tr>"
            footer += "</table>";
            //

            // =========================================================
            // ASSEMBLE XML & PDF
            // =========================================================
            xml += '<?xml version="1.0"?>\n<!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">';
            xml += "<pdf>";
            xml += "<head>";
            xml += style;
            xml += "<macrolist>";
            xml += "<macro id=\"nlheader\">";
            xml += header;
            xml += "</macro>";
            xml += "<macro id=\"nlfooter\">";
            xml += footer;
            xml += "</macro>";
            xml += "</macrolist>";
            xml += "</head>";

            xml += "<body font-size='10' size='A4' style='font-family: Helvetica,sans-serif;' footer='nlfooter' footer-height='" + footerHeight + "' padding='5mm 10mm 5mm 10mm'>";
            xml += body;
            xml += "\n</body>\n</pdf>";

            xml = xml.replace(/ & /g, ' &amp; ');

            response.renderPdf({
                xmlString: xml
            });

        } catch (e) {
            log.error('Error generating PDF', e);
            response.write('Error generating PDF: ' + e.message);
        }
    }

    return {
        onRequest: onRequest
    };
});