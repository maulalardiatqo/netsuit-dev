/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */
define(["N/render", "N/search", "N/record", "N/log", "N/file", "N/http", 'N/config', 'N/format', 'N/email', 'N/runtime'],
function(render, search, record, log, file, http, config, format, email, runtime) {

    // Kertas A4 = 841.89pt (tinggi) x 595.28pt (lebar).
    // Ruang bersih body = 841.89 - 15 (margin-top) - 15 (margin-bottom) - 155 (header) - 10 (footer) = 646.89pt.
    const PAGE_BODY_TARGET_PT = 615;
    const PRINTABLE_WIDTH_PT = 545; // 595.28 - 25 (margin-left) - 25 (margin-right)

    // Total kapasitas baris grid horizontal per halaman pada Bill of Materials
    const BOM_ROWS_PER_PAGE = 40;

    function escapeXmlSymbols(input) {
        if (input === null || input === undefined) return "";
        return String(input)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");
    }

    function formatDateToDDMMYYYY(dateInput) {
        if (!dateInput) return "";

        const dateObj = new Date(dateInput);
        if (isNaN(dateObj.getTime())) return "";

        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const year = dateObj.getFullYear();

        return `${day}/${month}/${year}`;
    }

    function formatQty(val) {
        const num = Number(val || 0);
        return String(parseFloat(num.toFixed(3)));
    }

    // Estimasi konservatif jumlah baris teks di dalam kolom tabel (dalam satuan pt)
    function estimateWrappedLines(text, colPercent, fontSizePt) {
        if (!text) return 1;
        const innerColWidthPt = Math.max(20, ((colPercent / 100) * PRINTABLE_WIDTH_PT) - 10);
        const avgCharWidthPt = fontSizePt * 0.62;
        const charsPerLine = Math.max(4, Math.floor(innerColWidthPt / avgCharWidthPt));

        const segments = String(text).split(/\r?\n/);
        let totalLines = 0;
        for (let i = 0; i < segments.length; i++) {
            totalLines += Math.max(1, Math.ceil(segments[i].length / charsPerLine));
        }
        return totalLines;
    }

    // Helper pembuat 1 baris kosong bergaris horizontal penuh (8 kolom BOM)
    // Menggunakan &#160; dan padding identik dengan baris data agar tinggi tiap baris presisi 100%
    function buildBomEmptyRow() {
        let row = "<tr>";
        row += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
        for (let c = 0; c < 7; c++) {
            row += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
        }
        row += "</tr>";
        return row;
    }

    function onRequest(context) {
        const recid = context.request.parameters.recId;
        log.debug('recid', recid);
        if (!recid) {
            return;
        }

        const rec = record.load({
            type: "workorder",
            id: recid
        });

        const order = escapeXmlSymbols(rec.getValue('tranid'));
        const locationRaw = rec.getText('location') || "";
        const location = escapeXmlSymbols(locationRaw);
        const itemId = rec.getValue('assemblyitem');

        let assemblyitemRaw = "";
        let itemNameRaw = "";

        if (itemId) {
            const assemblyitemSearchObj = search.create({
                type: "assemblyitem",
                filters: [
                    ["type", "anyof", "Assembly"],
                    "AND",
                    ["internalid", "anyof", itemId]
                ],
                columns: [
                    search.createColumn({ name: "itemid", label: "Name" }),
                    search.createColumn({ name: "displayname", label: "Display Name" })
                ]
            });

            assemblyitemSearchObj.run().each(function(result) {
                assemblyitemRaw = result.getValue({ name: "itemid" }) || "";
                itemNameRaw = result.getValue({ name: "displayname" }) || "";
                return false;
            });
        }

        const assemblyitem = escapeXmlSymbols(assemblyitemRaw);
        const itemName = escapeXmlSymbols(itemNameRaw);
        const createdDate = escapeXmlSymbols(formatDateToDDMMYYYY(rec.getValue('createddate')));
        const startDate = escapeXmlSymbols(rec.getText('startdate'));
        const endDate = escapeXmlSymbols(rec.getText('enddate'));
        const billOffMaterial = escapeXmlSymbols(rec.getText('billofmaterials'));
        const bomRevision = escapeXmlSymbols(rec.getText('billofmaterialsrevision'));
        const bomId = rec.getValue('billofmaterialsrevision');
        const qtyWO = Number(rec.getValue('quantity')) || 0;

        // Ambil seluruh urutan Manufacturing Routing
        const arrRoutingSteps = [];
        const manufacturingRouting = rec.getValue('manufacturingrouting');

        if (manufacturingRouting) {
            const manufacturingroutingSearchObj = search.create({
                type: "manufacturingrouting",
                filters: [
                    ["internalid", "anyof", manufacturingRouting]
                ],
                columns: [
                    search.createColumn({ name: "sequence", sort: search.Sort.ASC, label: "Operation Sequence" }),
                    search.createColumn({ name: "operationname", label: "Operation Name" }),
                    search.createColumn({ name: "manufacturingworkcenter", label: "Manufacturing Work Center" }),
                    search.createColumn({ name: "setuptime", label: "Setup Time" }),
                    search.createColumn({ name: "runrate", label: "Run Rate" })
                ]
            });

            manufacturingroutingSearchObj.run().each(function(result) {
                const rawSeq = result.getValue({ name: "sequence" }) || "";
                const rawOptName = result.getValue({ name: "operationname" }) || "";
                const rawManWO = result.getText({ name: "manufacturingworkcenter" }) || "";
                const setUpTime = Number(result.getValue({ name: "setuptime" })) || 0;
                const runRate = Number(result.getValue({ name: "runrate" })) || 0;

                const maxLines = Math.max(
                    estimateWrappedLines(rawOptName, 20, 8.5),
                    estimateWrappedLines(rawManWO, 18, 8.5)
                );

                arrRoutingSteps.push({
                    sequence: escapeXmlSymbols(rawSeq),
                    optName: escapeXmlSymbols(rawOptName),
                    manWO: escapeXmlSymbols(rawManWO),
                    estSetup: setUpTime * qtyWO,
                    estRunTime: runRate * qtyWO,
                    rowHeightPt: (maxLines * 11) + 9
                });
                return true;
            });
        }

        // Ambil komponen Bill of Materials Revision
        const arrBomComponents = [];

        if (bomId) {
            const bomrevisionSearchObj = search.create({
                type: "bomrevision",
                filters: [
                    ["internalid", "anyof", bomId]
                ],
                columns: [
                    search.createColumn({ name: "item", join: "component", label: "Item" }),
                    search.createColumn({ name: "quantity", join: "component", label: "Quantity" }),
                    search.createColumn({ name: "units", join: "component", label: "Units" })
                ]
            });

            const rawComponents = [];
            const uniqueItemIds = [];

            bomrevisionSearchObj.run().each(function(resV) {
                const compItemId = resV.getValue({ name: "item", join: "component" });

                if (compItemId && uniqueItemIds.indexOf(compItemId) === -1) {
                    uniqueItemIds.push(compItemId);
                }

                rawComponents.push({
                    itemId: compItemId,
                    qtyUnit: Number(resV.getValue({ name: "quantity", join: "component" })) || 0,
                    units: resV.getValue({ name: "units", join: "component" }) || ""
                });

                return true;
            });

            const itemDataMap = {};

            if (uniqueItemIds.length > 0) {
                search.create({
                    type: "item",
                    filters: [
                        ["internalid", "anyof", uniqueItemIds]
                    ],
                    columns: ["itemid", "displayname"]
                }).run().each(function(itemRes) {
                    itemDataMap[itemRes.id] = {
                        itemCode: itemRes.getValue("itemid") || "",
                        itemName: itemRes.getValue("displayname") || ""
                    };
                    return true;
                });
            }

            for (let i = 0; i < rawComponents.length; i++) {
                const comp = rawComponents[i];
                const itemInfo = itemDataMap[comp.itemId] || { itemCode: "", itemName: "" };
                const estQtyRequire = comp.qtyUnit * qtyWO;

                const rawCode = (itemInfo.itemCode || "").trim();
                const rawName = (itemInfo.itemName || "").trim();
                let combinedItemRaw = rawCode;
                if (rawName && rawCode.toLowerCase().indexOf(rawName.toLowerCase()) === -1) {
                    combinedItemRaw = rawCode ? (rawCode + " - " + rawName) : rawName;
                }

                const estLines = estimateWrappedLines(combinedItemRaw, 23, 8);

                arrBomComponents.push({
                    componentLabel: escapeXmlSymbols(combinedItemRaw),
                    qtyUnit: comp.qtyUnit,
                    units: escapeXmlSymbols(comp.units),
                    estQtyRequire: estQtyRequire,
                    estLines: estLines
                });
            }
        }

        const subsId = rec.getValue('subsidiary');
        let urlLogo = '';
        let subsName = '';

        if (subsId) {
            const subsidiariRec = record.load({
                type: "subsidiary",
                id: subsId,
                isDynamic: false
            });
            const logo = subsidiariRec.getValue('logo');

            if (logo) {
                const filelogo = file.load({ id: logo });
                urlLogo = filelogo.url.replace(/&/g, "&amp;");
            }
            subsName = escapeXmlSymbols(subsidiariRec.getValue('name'));
        }

        let style = "<style type='text/css'>";
        style += ".tg {border-collapse:collapse; border-spacing: 0; width: 100%;}";
        style += ".tg td, .tg th {align: left; text-align: left; vertical-align: top;}";
        style += ".tg .tg-headerlogo {align: left; border: none;}";
        style += "</style>";

        const logoTag = urlLogo
            ? "<img src='" + urlLogo + "' width='20%' height='20%'></img>"
            : "";

        // ================= HEADER =================
        let header = "<table class='tg' width='100%' style='table-layout:fixed; font-size:9pt; line-height:11pt;'>";
        header += "<tbody>";
        header += "<tr>";
        header += "<td style='width:16%; padding:0;'></td>";
        header += "<td style='width:29%; padding:0;'></td>";
        header += "<td style='width:8%; padding:0;'></td>";
        header += "<td style='width:47%; padding:0;'></td>";
        header += "</tr>";

        header += "<tr>";
        header += "<td class='tg-headerlogo' colspan='2' rowspan='3' style='padding:0;'>" + logoTag + "</td>";
        header += "<td></td>";
        header += "<td style='font-size:12pt; font-weight:bold; vertical-align:middle;'>Work Order " + order + "</td>";
        header += "</tr>";

        header += "<tr style='height:10pt;'><td></td><td></td></tr>";
        header += "<tr style='height:10pt;'><td></td><td></td></tr>";
        header += "<tr style='height:6pt;'><td colspan='4'></td></tr>";

        header += "<tr>";
        header += "<td style='padding:1.5pt 0;'>Subsidiary</td>";
        header += "<td style='padding:1.5pt 0;'>: " + subsName + "</td>";
        header += "<td></td>";
        header += "<td style='padding:1.5pt 0;'>Date Created : " + createdDate + "</td>";
        header += "</tr>";

        header += "<tr>";
        header += "<td style='padding:1.5pt 0;'>Location</td>";
        header += "<td style='padding:1.5pt 0;'>: " + location + "</td>";
        header += "<td></td>";
        header += "<td style='padding:1.5pt 0;'>Production Start Date : " + startDate + "</td>";
        header += "</tr>";

        header += "<tr>";
        header += "<td style='padding:1.5pt 0;'>Assembly Item</td>";
        header += "<td style='padding:1.5pt 0;'>: " + assemblyitem + "</td>";
        header += "<td></td>";
        header += "<td style='padding:1.5pt 0;'>Production End Date : " + endDate + "</td>";
        header += "</tr>";

        header += "<tr>";
        header += "<td style='padding:1.5pt 0;'>Item Display Name</td>";
        header += "<td style='padding:1.5pt 0;'>: " + itemName + "</td>";
        header += "<td></td>";
        header += "<td style='padding:1.5pt 0;'>Bill of Materials : " + billOffMaterial + "</td>";
        header += "</tr>";

        header += "<tr>";
        header += "<td style='padding:1.5pt 0;'>Plan Quantity</td>";
        header += "<td style='padding:1.5pt 0;'>: " + qtyWO + "</td>";
        header += "<td></td>";
        header += "<td style='padding:1.5pt 0;'>Bill of Materials Revision : " + bomRevision + "</td>";
        header += "</tr>";

        header += "</tbody>";
        header += "</table>";

        let body = "";

        // ================= PAGE 1: BILL OF MATERIALS (FULL HORIZONTAL GRID LINES) =================
        body += "<table class='tg' width='100%' style='table-layout:fixed; font-size:8pt; line-height:9.5pt;'>";
        body += "<thead>";
        body += "<tr>";
        body += "<th style='width:23%; padding:0;'></th>";
        body += "<th style='width:16%; padding:0;'></th>";
        body += "<th style='width:11%; padding:0;'></th>";
        body += "<th style='width:9%; padding:0;'></th>";
        body += "<th style='width:10%; padding:0;'></th>";
        body += "<th style='width:8%; padding:0;'></th>";
        body += "<th style='width:9%; padding:0;'></th>";
        body += "<th style='width:14%; padding:0;'></th>";
        body += "</tr>";

        body += "<tr>";
        body += "<th colspan='8' style='border:1px solid black; font-weight:bold; padding:3pt 4pt;'>Bill of Materials</th>";
        body += "</tr>";

        body += "<tr>";
        body += "<th style='border:1px solid black; border-top:none; font-weight:bold; padding:3pt 4pt;'>Component Item</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt; align:center; text-align:center;'>Est.Quantity Required</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt; align:center; text-align:center;'>Lot/No Bag</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt; align:center; text-align:center;'>Berat</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt; align:center; text-align:center;'>Kadar Sn %</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt;'>Pb</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt;'>Reasisi</th>";
        body += "<th style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3pt 4pt; align:center; text-align:center;'>Note/Comment</th>";
        body += "</tr>";
        body += "</thead>";

        body += "<tbody>";

        const numComp = arrBomComponents.length;

        if (numComp === 0) {
            // Jika tidak ada komponen BOM, tetap cetak 40 baris horizontal penuh
            for (let r = 0; r < BOM_ROWS_PER_PAGE; r++) {
                body += buildBomEmptyRow();
            }
        } else {
            // Uji apakah pembagian rata 40 baris memenuhi batas jarak minimal (5 baris untuk komp 1, 3 baris untuk komp 2+)
            const baseSlots = Math.floor(BOM_ROWS_PER_PAGE / numComp);
            const remainderSlots = BOM_ROWS_PER_PAGE % numComp;
            const evenEmptyCounts = [];
            let canUseEvenSplit = true;

            for (let j = 0; j < numComp; j++) {
                const allocatedSlots = baseSlots + (j < remainderSlots ? 1 : 0);
                const emptyAfter = allocatedSlots - arrBomComponents[j].estLines;
                const minRequiredEmpty = (j === 0) ? 5 : 3;

                if (emptyAfter < minRequiredEmpty) {
                    canUseEvenSplit = false;
                    break;
                }
                evenEmptyCounts.push(emptyAfter);
            }

            if (canUseEvenSplit) {
                // MODE PROPORSIONAL (contoh: 2 item pada 40 baris -> item 1 di baris 1, item 2 di baris 21)
                for (let j = 0; j < numComp; j++) {
                    const comp = arrBomComponents[j];

                    body += "<tr>";
                    body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>" + (comp.componentLabel || "&#160;") + "</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt; align:center; text-align:center;'>" + formatQty(comp.estQtyRequire) + "</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "</tr>";

                    for (let b = 0; b < evenEmptyCounts[j]; b++) {
                        body += buildBomEmptyRow();
                    }
                }
            } else {
                // MODE PADAT / MEPET: Jarak komponen 1 -> 2 = 5 baris kosong, komponen 2 -> dst = 3 baris kosong
                let slotsUsedOnCurrentPage = 0;
                let isMultiPageBom = false;

                for (let j = 0; j < numComp; j++) {
                    const comp = arrBomComponents[j];

                    if (slotsUsedOnCurrentPage + comp.estLines > BOM_ROWS_PER_PAGE) {
                        isMultiPageBom = true;
                        slotsUsedOnCurrentPage = comp.estLines;
                    } else {
                        slotsUsedOnCurrentPage += comp.estLines;
                    }

                    body += "<tr>";
                    body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>" + (comp.componentLabel || "&#160;") + "</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt; align:center; text-align:center;'>" + formatQty(comp.estQtyRequire) + "</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:2pt 4pt;'>&#160;</td>";
                    body += "</tr>";

                    const gapRows = (j === 0) ? 5 : 3;

                    for (let b = 0; b < gapRows; b++) {
                        if (slotsUsedOnCurrentPage + 1 > BOM_ROWS_PER_PAGE) {
                            isMultiPageBom = true;
                            slotsUsedOnCurrentPage = 1;
                        } else {
                            slotsUsedOnCurrentPage += 1;
                        }
                        body += buildBomEmptyRow();
                    }
                }

                // Isi sisa ruang di bagian bawah halaman terakhir BOM dengan baris horizontal penuh
                const targetSlotsLastPage = isMultiPageBom ? (BOM_ROWS_PER_PAGE - 1) : BOM_ROWS_PER_PAGE;
                const remainingBottomRows = Math.max(0, targetSlotsLastPage - slotsUsedOnCurrentPage);

                for (let r = 0; r < remainingBottomRows; r++) {
                    body += buildBomEmptyRow();
                }
            }
        }

        body += "</tbody>";
        body += "</table>";

        // PAGE BREAK MENUJU PAGE 2
        body += "<pbr/>";

        // ================= PAGE 2: ROUTING & ACTIVITY DETAIL (FULL PAGE) =================
        body += "<table class='tg' width='100%' style='table-layout:fixed; font-size:8.5pt; line-height:11pt;'>";
        body += "<tbody>";

        body += "<tr>";
        body += "<td style='width:15%; padding:0;'></td>";
        body += "<td style='width:20%; padding:0;'></td>";
        body += "<td style='width:18%; padding:0;'></td>";
        body += "<td style='width:12%; padding:0;'></td>";
        body += "<td style='width:10%; padding:0;'></td>";
        body += "<td style='width:10%; padding:0;'></td>";
        body += "<td style='width:15%; padding:0;'></td>";
        body += "</tr>";

        body += "<tr>";
        body += "<td colspan='7' style='border:1px solid black; font-weight:bold; padding:4pt 5pt;'>Routing</td>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style='border:1px solid black; border-top:none; font-weight:bold; padding:4pt 5pt;'>Operation Sequence</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Operation Name</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Manufacturing Work Center</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Est.Setup Time</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Est.Run Time</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Act.Run Time</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Note/Comment</td>";
        body += "</tr>";

        let routingUsedPt = 0;

        if (arrRoutingSteps.length > 0) {
            for (let r = 0; r < arrRoutingSteps.length; r++) {
                const step = arrRoutingSteps[r];
                routingUsedPt += step.rowHeightPt;

                body += "<tr>";
                body += "<td style='border:1px solid black; border-top:none; padding:4pt 5pt;'>" + step.sequence + "</td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'>" + step.optName + "</td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'>" + step.manWO + "</td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt; align:right; text-align:right;'>" + step.estSetup + "</td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt; align:right; text-align:right;'>" + step.estRunTime + "</td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
                body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
                body += "</tr>";
            }
        } else {
            routingUsedPt += 20;
            body += "<tr style='height:20pt;'>";
            body += "<td style='border:1px solid black; border-top:none; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:4pt 5pt;'></td>";
            body += "</tr>";
        }

        body += "<tr>";
        body += "<td colspan='7' style='border:1px solid black; border-top:none; font-weight:bold; padding:4pt 5pt;'>Activity Detail</td>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style='border:1px solid black; border-top:none; font-weight:bold; padding:4pt 5pt;'>No</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Tanggal</td>";
        body += "<td colspan='5' style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:4pt 5pt;'>Ket</td>";
        body += "</tr>";

        const pageRoutingFixedPt = 92;
        const spacerPtRouting = Math.max(30, Math.round(PAGE_BODY_TARGET_PT - pageRoutingFixedPt - routingUsedPt));

        body += "<tr style='height:" + spacerPtRouting + "pt;'>";
        body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "<td colspan='5' style='border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";

        // PAGE BREAK MENUJU PAGE 3
        body += "<pbr/>";

        // ================= PAGE 3: OUTPUT DETAIL (FULL PAGE) =================
        body += "<table class='tg' width='100%' style='table-layout:fixed; font-size:8pt; line-height:10.5pt;'>";
        body += "<tbody>";

        body += "<tr>";
        body += "<td style='width:23%; padding:0;'></td>";
        body += "<td style='width:15%; padding:0;'></td>";
        body += "<td style='width:40%; padding:0;'></td>";
        body += "<td style='width:22%; padding:0;'></td>";
        body += "</tr>";

        body += "<tr>";
        body += "<td colspan='4' style='border:1px solid black; font-weight:bold; padding:3.5pt 4pt;'>Output Detail</td>";
        body += "</tr>";

        body += "<tr>";
        body += "<td style='border:1px solid black; border-top:none; font-weight:bold; padding:3.5pt 4pt;'>Item Assembly</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3.5pt 4pt;'>Display Name</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3.5pt 4pt;'>Quantity/Lot</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; padding:3.5pt 4pt;'>Note</td>";
        body += "</tr>";

        const outputMaxLines = Math.max(
            estimateWrappedLines(assemblyitemRaw, 15, 8),
            estimateWrappedLines(itemNameRaw, 15, 8)
        );
        const outputRowPt = (outputMaxLines * 10.5) + 8;

        body += "<tr>";
        body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:3.5pt 4pt;'>" + assemblyitem + "</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:3.5pt 4pt;'>" + itemName + "</td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:3.5pt 4pt;'></td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:3.5pt 4pt;'></td>";
        body += "</tr>";

        const pageOutputFixedPt = 38;
        const spacerPtOutput = Math.max(30, Math.round(PAGE_BODY_TARGET_PT - pageOutputFixedPt - outputRowPt));

        body += "<tr style='height:" + spacerPtOutput + "pt;'>";
        body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "<td style='border-right:1px solid black; border-bottom:1px solid black; padding:0;'></td>";
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";

        let footer = "<table class='tg' style='table-layout:fixed;'>";
        footer += "<tbody><tr style='height:1pt;'><td></td></tr></tbody>";
        footer += "</table>";

        let xml = '<?xml version="1.0"?>\n<!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">';
        xml += "<pdf>";
        xml += "<head>";
        xml += style;
        xml += "<macrolist>";
        xml += "<macro id=\"nlheader\">" + header + "</macro>";
        xml += "<macro id=\"nlfooter\">" + footer + "</macro>";
        xml += "</macrolist>";
        xml += "</head>";
        xml += "<body size='A4' font-size='9' style='font-family: Tahoma,sans-serif; margin-top: 15pt; margin-bottom: 15pt; margin-left: 25pt; margin-right: 25pt; padding: 0pt;' header='nlheader' header-height='155pt' footer='nlfooter' footer-height='10pt'>";
        xml += body;
        xml += "\n</body>\n</pdf>";

        context.response.renderPdf({
            xmlString: xml
        });
    }

    return {
        onRequest: onRequest
    };
});