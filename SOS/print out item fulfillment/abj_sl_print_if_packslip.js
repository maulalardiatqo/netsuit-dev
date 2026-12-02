/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */

define(["N/render", "N/search", "N/record", "N/log", "N/file", "N/http", 'N/config', 'N/format', 'N/email', 'N/runtime'],
function(render, search, record, log, file, http, config, format, email, runtime) {

    function escapeXmlSymbols(input) {
        if (!input || typeof input !== "string") {
            return input;
        }
        return input.replace(/&/g, "&amp;");
    }
    function onRequest(context) {
        var recid = context.request.parameters.recId;
        log.debug('recid', recid)
        if(!recid){
            return
        }
        var rec = record.load({
            type : "itemfulfillment",
            id : recid
        });
        var subsId = rec.getValue('subsidiary');
        var urlLogo = '';
        var state = '';
        var subsName = '';
        var subsAddress = '';
        var taxId = '';
        if(subsId){
            var subsidiariRec = record.load({
                type: "subsidiary",
                id: subsId,
                isDynamic: false,
            });
            var logo = subsidiariRec.getValue('logo');
            var filelogo;
            
            if (logo) {
                filelogo = file.load({
                    id: logo
                });
                urlLogo = filelogo.url.replace(/&/g, "&amp;");
            }
            state = escapeXmlSymbols(subsidiariRec.getValue('state'));
            subsName = escapeXmlSymbols(subsidiariRec.getValue('name'));
            log.debug('subsName', subsName)
            subsAddress = escapeXmlSymbols(subsidiariRec.getValue("mainaddress_text"));
            taxId = subsidiariRec.getValue('federalidnumber');
        }
       
        var dateTrans = rec.getText('trandate')
        var docNumb = rec.getValue('tranid')
        var shipTO = rec.getValue('shipaddress')
        var noResiSOS = rec.getValue('custbody5');
        var noBox = ''
        var packageLine = rec.getLineCount({ sublistId : "package"})
        if(packageLine > 0){
            for(var a = 0; a < packageLine; a++){
                noBox = rec.getSublistValue({
                    sublistId : 'package',
                    fieldId : 'packagecartonnumber',
                    line : a
                })
            }
        }

        var allItem = [];
        var lineCount = rec.getLineCount({ sublistId: 'item' });
        var itemIds = [];
        var sublistData = [];

        // 1. Ambil data langsung dari sublist 'item' pada record Item Fulfillment
        for (var i = 0; i < lineCount; i++) {
            var itemId = rec.getSublistValue({
                sublistId: 'item',
                fieldId: 'item',
                line: i
            });
            var description = rec.getSublistValue({
                sublistId: 'item',
                fieldId: 'description',
                line: i
            });
            var unit = rec.getSublistValue({
                sublistId: 'item',
                fieldId: 'unitsdisplay',
                line: i
            }) || rec.getSublistText({
                sublistId: 'item',
                fieldId: 'units',
                line: i
            }) || '';
            var qty = rec.getSublistValue({
                sublistId: 'item',
                fieldId: 'quantity',
                line: i
            }) || 0;

            if (itemId) {
                if (itemIds.indexOf(itemId) === -1) {
                    itemIds.push(itemId);
                }
                sublistData.push({
                    itemId: itemId,
                    unit: unit,
                    qty: qty,
                    description : description
                });
            }
        }

        // 2. Ambil field yang butuh join ke Item menggunakan 1x Saved Search
        var itemDetailsMap = {};
        if (itemIds.length > 0) {
            const itemSearchObj = search.create({
                type: search.Type.ITEM,
                filters: [
                    ["internalid", "anyof", itemIds]
                ],
                columns: [
                    search.createColumn({ name: "upccode", label: "UPC Code" }),
                    search.createColumn({ name: "custitem_sos_original_color", label: "SOS - Original Color" })
                ]
            });

            itemSearchObj.run().each(function(result) {
                itemDetailsMap[result.id] = {
                    upcCode: result.getValue({ name: "upccode" }) || '',
                    color: result.getValue({ name: "custitem_sos_original_color" }) || ''
                };
                return true;
            });
        }

        // 3. Gabungkan data sublist dan hasil saved search ke allItem
        sublistData.forEach(function(line) {
            var detail = itemDetailsMap[line.itemId] || {};
            allItem.push({
                upcCode: escapeXmlSymbols(detail.upcCode || ''),
                unit: escapeXmlSymbols(line.unit),
                description: escapeXmlSymbols(line.description || ''),
                color: escapeXmlSymbols(detail.color || ''),
                qty: line.qty
            });
        });

        var response = context.response;
        var xml = "";
        var header = "";
        var body = "";
        var headerHeight = '32%';
        var style = "";
        var footer = "";

        style += "<style type='text/css'>";
        style += ".tg {border-collapse:collapse; border-spacing: 0; width: 100%;}";
        style += ".tg .tg-headerlogo{align:right; border-right: none;border-left: none;border-top: none;border-bottom: none;}";
        // style += ".tg .img-logo { max-width: 250px; height: auto; max-height: 80px; object-fit: contain; }";
        // style += ".tg .tg-img-logo-a{width:150px; height:70px; object-vit:cover;}";
        style += ".tg .tg-headerrow{align: right;font-size:12px;}";
        style += ".tg .tg-headerrow_legalName{align: right;font-size:13px;word-break:break-all; font-weight: bold;}";
        style += ".tg .tg-headerrow_Total{align: right;font-size:16px;word-break:break-all; font-weight: bold;}";
        style += ".tg .tg-headerrow_left{align: left;font-size:12px;}";
        style += ".tg .tg-head_body{align: left;font-size:10px; border-top: 3px solid black; border-bottom: 3px solid black;}";
        style += ".tg .tg-b_body{align: left;font-size:10px; border-bottom: solid black 2px;}";
        style += ".tg .tg-f_body{align: right;font-size:14px;border-bottom: solid black 2px;}";
        style += ".tg .tg-foot{font-size:11px; color: #808080; position: absolute; bottom: 0;}";
        style += ".second-table { page-break-before: always; }";
        style += "</style>";

        header += "<table class='tg' width=\"100%\"  style=\"table-layout:fixed; font-size:10px;\">";
        header += "<tbody>";
        header += "<tr>";
        header += "<td style='width:45%'></td>"
        header += "<td style='width:2%'></td>"
        header += "<td style='width:17%'></td>"
        header += "<td style='width:17%'></td>"
        header += "<td style='width:19%'></td>"
        header += "</tr>";
        
        header += "<tr>";
        header += "<td colspan='2' rowspan='3' class='tg-headerlogo' style='align:left;'><img src='" + urlLogo + "' width='100%' height='100%'></img></td>";
        header += "<td></td>"
        header += "<td colspan='2' style='font-weight:bold; font-size:14px;'>Packing Slip</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td></td>"
        header += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Order Date</td>"
        header += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Order#</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td></td>"
        header += "<td style='border:1px solid black;'>"+dateTrans+"</td>"
        header += "<td style='border:1px solid black;'>"+docNumb+"</td>"
        header += "</tr>";

        header += "<tr style='height:10px;'>";
        header += "<td style='font-weight:bold;'></td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td style='font-weight:bold;'>"+subsName+"</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td style='font-weight:bold;'>"+subsAddress+"</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td style='font-weight:bold;'>Tax ID"+taxId+"</td>"
        header += "</tr>";

        header += "<tr style='height:20px;'>";
        header += "<td style='font-weight:bold;'></td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td style='font-size:14px; background-color:black; color:#FFFFFF; border:1px solid black;'>Ship To</td>"
        header += "</tr>";

        header += "<tr style='height:80px;'>";
        header += "<td style='border:1px solid black;'>"+shipTO+"</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td colspan='3'></td>"
        header += "<td style='font-size:14px; background-color:black; color:#FFFFFF; border:1px solid black;'>Ship Date</td>"
        header += "<td style='font-size:14px; background-color:black; color:#FFFFFF; border:1px solid black;'>Tracking#</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td colspan='3'></td>"
        header += "<td style='border:1px solid black;'>"+dateTrans+"</td>"
        header += "<td style='border:1px solid black;'>"+noResiSOS+"</td>"
        header += "</tr>";
        

        header += "<tr style='height:20px;'>";
        header += "</tr>";

        header += "</tbody>";
        header += "</table>";

        body+= "<table class='tg' width=\"100%\"  style=\"table-layout:fixed; font-size:11px;\">";
        body += "<tbody>";

        body += "<tr>";
        body += "<td style='width:15%'></td>"
        body += "<td style='width:15%'></td>"
        body += "<td style='width:25%'></td>"
        body += "<td style='width:10%'></td>"
        body += "<td style='width:10%'></td>"
        body += "<td style='width:10%'></td>"
        body += "<td style='width:15%'></td>"
        body += "</tr>";

        body += "<tr>";
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>UPC Code</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>SKU</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Description</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Colos</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Size</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>Qtt</td>"
        body += "<td style='background-color:black; color:#FFFFFF; border:1px solid black;'>No Box</td>"
        body += "</tr>";

        allItem.forEach(data=>{
                var upcCode = data.upcCode
                var unit = data.unit
                var description = data.description
                var color = data.color
                var qty = data.qty

                body += "<tr>";
                body += "<td style='border-left:1px solid black;'>"+upcCode+"</td>"
                body += "<td style=''>"+unit+"</td>"
                body += "<td style=''>"+description+"</td>"
                body += "<td style=''>"+color+"</td>"
                body += "<td style=''>Size</td>"
                body += "<td style=''>"+qty+"</td>"
                body += "<td style='border-right:1px solid black;'>"+noBox+"</td>"
                body += "</tr>";
        })
        body += "<tr>";
        body += "<td colspan='7' style='border-top:1px solid black;'></td>"
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";


        footer += "<table class='tg' style='table-layout: fixed; font-size:11px;'>";
        footer += "<tbody>";

        footer += "<tr>";
        footer += "<td style='width:25%'></td>"
        footer += "<td style='width:25%'></td>"
        footer += "<td style='width:25%'></td>"
        footer += "<td style='width:25%'></td>"
        footer += "</tr>";

        footer += "<tr>";
        footer += "<td style='align:center;'>(Sender)</td>"
        footer += "<td style='align:center;'>(Checker)</td>"
        footer += "<td style='align:center;'>(Delivery)</td>"
        footer += "<td style='align:center;'>((Receiver)</td>"
        footer += "</tr>";

        footer += "</tbody>";
        footer += "</table>";

        var xml = '<?xml version="1.0"?>\n<!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">';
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
        xml += "</head>"
        xml += "<body font-size='10' style='font-family: Tahoma,sans-serif;height: 29.7cm; width: 21cm; margin-top:5px; padding-top:5px;' header='nlheader' header-height='" + headerHeight + "' footer='nlfooter' footer-height='10%'>";
        xml += body;
        xml += "\n</body>\n</pdf>";

        // page dua

        xml = xml.replace(/ & /g, ' &amp; ');
        response.renderPdf({
            xmlString: xml
        });

    }
    return {
        onRequest: onRequest,
    };
});