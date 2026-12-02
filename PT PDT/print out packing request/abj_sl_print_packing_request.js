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
        }
       
        var dateTrans = rec.getValue('trandate')
        var docNumb = rec.getValue('tranid')
        var formattedDate = dateTrans.toLocaleDateString('en-GB', { 
            weekday: 'long', 
            day: 'numeric', 
            month: 'long', 
            year: 'numeric' 
        });
        var issue = rec.getValue('custbody_pdt_issue');
        var noLotDiPacking = rec.getValue('custbody_pdt_lot_packing');
        log.debug('noLotDiPacking', noLotDiPacking)
        var prosesPacking = rec.getValue('custbody_pdt_proses_packing');
        var notesPacking = rec.getValue('custbody_pdt_sisa_stump');
        var kebutuhan = rec.getValue('custbody_pdt_kebutuhan1');
        var kebutuhanLainya = rec.getValue('custbody_pdt_kebutuhan_lainnya');
        var customer = rec.getText('entity');
        var lcPo = '';
        var createdFrom = rec.getValue('createdfrom');
        if(createdFrom){
            var recSO = record.load({
                type : "salesorder",
                id : createdFrom
            })
            lcPo = recSO.getValue('otherrefnum');
        }
        log.debug('lcPo', lcPo)
        var response = context.response;
        var xml = "";
        var header = "";
        var body = "";
        var headerHeight = '12%';
        var style = "";
        var footer = "";
        var heighLogo 
        if(subsId == '1'){
            heighLogo = 50
        }else if(subsId == '2'){
            heighLogo = 48
        }else if(subsId == '3'){
            heighLogo = 15
        }else if(subsId == '4'){
            heighLogo = 17
        }else if(subsId == '5'){
            heighLogo = 25
        }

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
        header += "<td style='width:25%'></td>"
        header += "<td style='width:25%'></td>"
        header += "<td style='width:25%'></td>"
        header += "<td style='width:25%'></td>"
        header += "</tr>";
        
        header += "<tr>";
        header += "<td class='tg-headerlogo' style='width:30%; align:left;'><img src='" + urlLogo + "' width='10%' height='10%'></img></td>";
        header += "<td colspan='2' style='align:center; font-weight:bold; font-size:18px;'>PACKING REQUEST</td>"
        header += "<td></td>"
        header += "</tr>";

        header += "<tr style='height:20px;'>";
        header += "</tr>";

        header += "<tr>";
        header += "<td style='border:1px solid black; border-right:none; border-bottom:none;'>Date</td>"
        header += "<td style='border:1px solid black; border-right:none; border-bottom:none;'>"+formattedDate+"</td>"
        header += "<td style='border:1px solid black; border-right:none; border-bottom:none;'>Document Number</td>"
        header += "<td style='border:1px solid black; border-bottom:none;'>"+docNumb+"</td>"
        header += "</tr>";

        header += "<tr>";
        header += "<td style='border:1px solid black; border-right:none;'>Issue</td>"
        header += "<td style='border:1px solid black; align:center;' colspan='3'>"+issue+"</td>"
        header += "</tr>";

        header += "<tr style='height:20px;'>";
        header += "</tr>";

        header += "</tbody>";
        header += "</table>";

        body+= "<table class='tg' width=\"100%\"  style=\"table-layout:fixed; font-size:11px;\">";
        body += "<tbody>";

        body += "<tr>";
        body += "<td style='width:5%'></td>"
        body += "<td style='width:70%'></td>"
        body += "<td style='width:25%'></td>"
        body += "</tr>";

        body += "<tr>";
        body += "<td style=''>1.</td>"
        body += "<td style='' colspan='2'>"+noLotDiPacking+"</td>"
        body += "</tr>";

        body += "<tr style='height:10px;'>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style=''>2.</td>"
        body += "<td style='' colspan='2'>"+prosesPacking+"</td>"
        body += "</tr>";

        body += "<tr style='height:10px;'>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style=''>3.</td>"
        body += "<td style='' colspan='2'>"+notesPacking+"</td>"
        body += "</tr>";

        body += "<tr style='height:10px;'>";
        body += "</tr>";

        body += "<tr>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style=''></td>"
        body += "<td style=''>(*Untuk Kebutuhan "+customer+" : "+kebutuhan+"</td>"
        body += "<td>LC/PO : "+lcPo+"</td>"
        body += "</tr>";

        body += "<tr>";
        body += "<td style=''></td>"
        body += "<td style=''>(*Untuk Kebutuhan : "+kebutuhanLainya+"</td>"
        body += "<td>LC/PO : </td>"
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";


        footer += "<table class='tg' style='table-layout: fixed; font-size:11px;'>";
        footer += "<tbody>";

        footer += "<tr>";
        footer += "<td style='width:30%'></td>"
        footer += "<td style='width:40%'></td>"
        footer += "<td style='width:30%'></td>"
        footer += "</tr>";

        footer += "<tr>";
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'>Prepared By</td>"
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'>Accepted By</td>"
        footer += "<td style='align:center; border: 1px soli black; border-bottom:none;'>Approved By</td>"
        footer += "</tr>";

        footer += "<tr style='height:100px;'>";
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-bottom:none;'></td>"
        footer += "</tr>";

        footer += "<tr style='height:20px;'>";
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-bottom:none;'></td>"
        footer += "</tr>";

        footer += "<tr style='height:20px;'>";
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-right:none; border-bottom:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-bottom:none;'></td>"
        footer += "</tr>";

        footer += "<tr style='height:20px;'>";
        footer += "<td style='align:center; border: 1px soli black; border-right:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black; border-right:none;'></td>"
        footer += "<td style='align:center; border: 1px soli black;'></td>"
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
        xml += "<body font-size='10' style='font-family: Tahoma,sans-serif;height: 29.7cm; width: 21cm; margin-top:5px; padding-top:5px;' header='nlheader' header-height='" + headerHeight + "' footer='nlfooter' footer-height='18%'>";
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