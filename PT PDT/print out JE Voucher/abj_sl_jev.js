/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */
define(["N/render", "N/search", "N/record", "N/log", "N/file", "N/http", 'N/config', 'N/format', 'N/email', 'N/runtime'],
function(render, search, record, log, file, http, config, format, email, runtime) {

    const PAGE_CONFIG = {
        A4: {
            pageSize: 'A4',
            width: '21cm',
            height: '29.7cm',
            baseFont: '10',
            headerFont: '10px',
            titleFont: '15px',
            tableFont: '9px',
            summaryFont: '9.5px',
            footerFont: '9.5px',
            cellPadding: '3px 5px',
            headerHeight: '11%',
            footerHeight: '14.5%',
            logoWidth: '22%',
            minTableBodyHeight: 745,
            tableHeaderHeightEst: 24,
            baseRowPadding: 6,
            lineHeightEst: 11.5,
            charsPerLine: { accName: 24, memo: 32, dept: 16 },
            descLabelWidth: '62px',
            descBoxHeight: '24px',
            sigSpaceHeight: '46px',
            headerColWidths: ['25%', '43%', '32%'],
            // [Account No, Account Name, Debit, Credit, Memo, Department]
            tableColWidths: ['12%', '20%', '14%', '14%', '26%', '14%']
        },
        A5: {
            pageSize: 'A5-landscape',
            width: '21cm',
            height: '14.8cm',
            baseFont: '8.5',
            headerFont: '8.5px',
            titleFont: '13px',
            tableFont: '8px',
            summaryFont: '8.5px',
            footerFont: '8.5px',
            cellPadding: '2px 4px',
            headerHeight: '15.5%',
            footerHeight: '24%',
            logoWidth: '18%',
            minTableBodyHeight: 295,
            tableHeaderHeightEst: 20,
            baseRowPadding: 4,
            lineHeightEst: 10,
            charsPerLine: { accName: 27, memo: 35, dept: 18 },
            descLabelWidth: '54px',
            descBoxHeight: '18px',
            sigSpaceHeight: '28px',
            headerColWidths: ['25%', '43%', '32%'],
            // [Account No, Account Name, Debit, Credit, Memo, Department]
            tableColWidths: ['12%', '20%', '14%', '14%', '26%', '14%']
        }
    };

    function escapeXmlSymbols(input) {
        if (!input || typeof input !== "string") {
            return input;
        }
        return input
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;");
    }

    const amountToWordsEN = (rawAmount, options = {}) => {
        if (rawAmount === null || rawAmount === undefined || rawAmount === '') return '';

        const {
            currency = '',
            centLabel = 'Cents',
            suffix = ''
        } = options;

        const cleaned = String(rawAmount).replace(/,/g, '').trim();
        if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) return '';

        const isNegative = cleaned.startsWith('-');
        const unsigned = isNegative ? cleaned.slice(1) : cleaned;
        const [rawInt, rawDec = ''] = unsigned.split('.');

        const ones = {
            1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five',
            6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine'
        };
        const teens = {
            10: 'Ten', 11: 'Eleven', 12: 'Twelve', 13: 'Thirteen', 14: 'Fourteen',
            15: 'Fifteen', 16: 'Sixteen', 17: 'Seventeen', 18: 'Eighteen', 19: 'Nineteen'
        };
        const tens = {
            2: 'Twenty', 3: 'Thirty', 4: 'Forty', 5: 'Fifty',
            6: 'Sixty', 7: 'Seventy', 8: 'Eighty', 9: 'Ninety'
        };
        const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion', 'Quadrillion'];

        const convertHundredBlock = (threeDigits) => {
            const h = Number(threeDigits[0]);
            const t = Number(threeDigits[1]);
            const u = Number(threeDigits[2]);
            const words = [];

            if (h > 0) words.push(`${ones[h]} Hundred`);

            if (t === 1) {
                words.push(teens[10 + u]);
            } else {
                if (t > 1 && u > 0) {
                    words.push(`${tens[t]} ${ones[u]}`);
                } else if (t > 1) {
                    words.push(tens[t]);
                } else if (u > 0) {
                    words.push(ones[u]);
                }
            }

            return words.join(' ');
        };

        const convertIntegerPart = (numStr) => {
            const trimmed = numStr.replace(/^0+/, '');
            if (!trimmed) return 'Zero';

            const padLen = Math.ceil(trimmed.length / 3) * 3;
            const padded = trimmed.padStart(padLen, '0');
            const totalBlocks = padded.length / 3;
            const segments = [];

            for (let i = 0; i < totalBlocks; i++) {
                const block = padded.slice(i * 3, i * 3 + 3);
                if (block === '000') continue;

                const blockWords = convertHundredBlock(block);
                const scaleWord = scales[totalBlocks - 1 - i];
                segments.push(scaleWord ? `${blockWords} ${scaleWord}` : blockWords);
            }

            return segments.join(' ');
        };

        const mainWords = convertIntegerPart(rawInt);
        const centsNum = rawDec ? Number(rawDec.padEnd(2, '0').slice(0, 2)) : 0;

        const result = [];
        if (isNegative && (mainWords !== 'Zero' || centsNum > 0)) {
            result.push('Minus');
        }

        result.push(mainWords);
        if (currency) result.push(currency);

        if (centsNum > 0) {
            const centWords = convertHundredBlock(String(centsNum).padStart(3, '0'));
            result.push(`and ${centWords}${centLabel ? ' ' + centLabel : ''}`);
        }

        if (suffix) result.push(suffix);

        return result.join(' ');
    };

    function formatCurrency(amount) {
        return format.format({
            value: amount || 0,
            type: format.Type.CURRENCY,
        });
    }

    const formatToDDMMMYYYY = (val) => {
        if (!val) return '';

        const months = [
            'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
            'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
        ];

        if (typeof val.getDate === 'function') {
            const day = String(val.getDate()).padStart(2, '0');
            return `${day} ${months[val.getMonth()]} ${val.getFullYear()}`;
        }

        const parts = String(val).trim().split('/');
        if (parts.length === 3) {
            const day = parts[0].padStart(2, '0');
            const month = months[parseInt(parts[1], 10) - 1];
            const year = parts[2];

            if (month) return `${day} ${month} ${year}`;
        }

        return String(val);
    };

    function onRequest(context) {
        const recid = context.request.parameters.recId;
        const sizeParam = (context.request.parameters.size || 'A4').toUpperCase();
        const layout = PAGE_CONFIG[sizeParam] || PAGE_CONFIG.A4;

        if (!recid) {
            return;
        }

        const journalentrySearchObj = search.create({
            type: "journalentry",
            settings: [{ "name": "consolidationtype", "value": "ACCTTYPE" }],
            filters: [
                ["type", "anyof", "Journal"],
                "AND",
                ["internalid", "anyof", recid],
                "AND",
                ["cogs", "is", "F"],
                "AND",
                ["taxline", "is", "F"]
            ],
            columns: [
                search.createColumn({ name: "tranid", label: "Document Number" }),
                search.createColumn({ name: "trandate", label: "Date" }),
                search.createColumn({ name: "memomain", label: "Memo (Main)" }),
                search.createColumn({ name: "subsidiary", label: "Subsidiary" }),
                search.createColumn({ name: "account", label: "Account" }),
                search.createColumn({ name: "debitamount", label: "Amount (Debit)" }),
                search.createColumn({ name: "creditamount", label: "Amount (Credit)" }),
                search.createColumn({ name: "department", label: "Department" }),
                search.createColumn({ name: "memo", label: "Memo" }),
                search.createColumn({ name: "number", join: "account", label: "Number" }),
                search.createColumn({ name: "name", join: "account", label: "Name" })
            ]
        });

        let subsId = '';
        let docNumb = '';
        let trandate = '';
        let memoMain = '';
        const allDataLine = [];
        let isHeaderLoaded = false;
        let totalDebit = 0;
        let totalCredit = 0;

        journalentrySearchObj.run().each(function(result) {
            if (!isHeaderLoaded) {
                subsId = result.getValue({ name: "subsidiary" });
                docNumb = escapeXmlSymbols(result.getValue({ name: "tranid" })) || '';
                trandate = result.getValue({ name: "trandate" });
                memoMain = escapeXmlSymbols(result.getValue({ name: "memomain" })) || '';
                isHeaderLoaded = true;
            }

            const accId = result.getValue({ name: "account" });
            const accNumber = escapeXmlSymbols(result.getValue({ name: "number", join: "account" })) || '';
            const accName = escapeXmlSymbols(result.getValue({ name: "name", join: "account" })) || '';
            const debit = parseFloat(result.getValue({ name: "debitamount" })) || 0;
            const credit = parseFloat(result.getValue({ name: "creditamount" })) || 0;
            const departmentId = result.getValue({ name: "department" }) || '';
            const departmentName = escapeXmlSymbols(result.getText({ name: "department" })) || '';
            const memo = escapeXmlSymbols(result.getValue({ name: "memo" })) || '';

            totalDebit += debit;
            totalCredit += credit;

            allDataLine.push({
                accId: accId,
                accNumber: accNumber,
                accName: accName,
                debit: debit,
                credit: credit,
                departmentId: departmentId,
                departmentName: departmentName,
                memo: memo
            });

            return true;
        });

        if (trandate) {
            trandate = formatToDDMMMYYYY(trandate);
        }

        let urlLogo = '';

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
        }

        let style = "<style type='text/css'>";
        style += ".tg {border-collapse:collapse; border-spacing: 0; width: 100%;}";
        style += ".tg-round {border-collapse:separate; border-spacing: 0; width: 100%;}";
        style += ".tg td, .tg-round td {text-align: left;}";
        style += "</style>";

        const logoTag = urlLogo
            ? "<img src='" + urlLogo + "' width='" + layout.logoWidth + "' height='" + layout.logoWidth + "'></img>"
            : "";

        // ================= HEADER (Logo + Kotak Journal Voucher Rounded) =================
        const hCol = layout.headerColWidths;
        let header = "<table class='tg' width='100%' style='table-layout:fixed; font-size:" + layout.headerFont + ";'>";
        header += "<tbody>";
        header += "<tr>";
        header += "<td style='width:" + hCol[0] + "; vertical-align:top;'>" + logoTag + "</td>";
        header += "<td style='width:" + hCol[1] + ";'></td>";
        header += "<td style='width:" + hCol[2] + "; vertical-align:top;'>";

        header += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.headerFont + ";'>";
        header += "<tbody>";
        header += "<tr>";
        header += "<td colspan='2' style='border:1px solid black; border-top-left-radius:6px; border-top-right-radius:6px; font-weight:bold; font-size:" + layout.titleFont + "; text-align:center; align:center; padding:3px 4px;'>Journal Voucher</td>";
        header += "</tr>";
        header += "<tr>";
        header += "<td style='width:38%; border-left:1px solid black; white-space:nowrap; padding:3px 2px 1px 6px;'>Voucher No.</td>";
        header += "<td style='width:62%; border-right:1px solid black; font-weight:bold; white-space:nowrap; padding:3px 6px 1px 2px;'>: " + docNumb + "</td>";
        header += "</tr>";
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:6px; white-space:nowrap; padding:1px 2px 3px 6px;'>Date</td>";
        header += "<td style='border-right:1px solid black; border-bottom:1px solid black; border-bottom-right-radius:6px; font-weight:bold; white-space:nowrap; padding:1px 6px 3px 2px;'>: " + trandate + "</td>";
        header += "</tr>";
        header += "</tbody>";
        header += "</table>";

        header += "</td>";
        header += "</tr>";
        header += "</tbody>";
        header += "</table>";

        // ================= BODY: FULL-HEIGHT MAIN TABLE =================
        const tCol = layout.tableColWidths;
        let body = "<table class='tg-round' width='100%' style='table-layout:fixed; font-size:" + layout.tableFont + ";'>";
        body += "<tbody>";

        // Header Kolom
        body += "<tr>";
        body += "<td style='width:" + tCol[0] + "; border:1px solid black; border-right:none; border-top-left-radius:6px; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Account No.</td>";
        body += "<td style='width:" + tCol[1] + "; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Account Name</td>";
        body += "<td style='width:" + tCol[2] + "; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Debit</td>";
        body += "<td style='width:" + tCol[3] + "; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Credit</td>";
        body += "<td style='width:" + tCol[4] + "; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Memo</td>";
        body += "<td style='width:" + tCol[5] + "; border:1px solid black; border-top-right-radius:6px; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Department</td>";
        body += "</tr>";

        // Baris Data + Hitung Estimasi Tinggi Akurat (termasuk header tabel & teks wrap)
        let estimatedUsed = layout.tableHeaderHeightEst;
        allDataLine.forEach(data => {
            const accLines = Math.ceil((data.accName || '').length / layout.charsPerLine.accName);
            const memoLines = Math.ceil((data.memo || '').length / layout.charsPerLine.memo);
            const deptLines = Math.ceil((data.departmentName || '').length / layout.charsPerLine.dept);
            const maxLines = Math.max(1, accLines, memoLines, deptLines);
            estimatedUsed += layout.baseRowPadding + (maxLines * layout.lineHeightEst);

            body += "<tr>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.accNumber + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.accName + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:right; align:right; vertical-align:top;'>" + formatCurrency(data.debit) + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:right; align:right; vertical-align:top;'>" + formatCurrency(data.credit) + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.memo + "</td>";
            body += "<td style='border-left:1px solid black; border-right:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.departmentName + "</td>";
            body += "</tr>";
        });

        // Spacer Row (memanjangkan garis tabel hingga menyisakan jarak tipis dengan footer)
        const spacerHeight = Math.max(10, Math.round(layout.minTableBodyHeight - estimatedUsed));

        body += "<tr style='height:" + spacerHeight + "px;'>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:6px;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; border-bottom-right-radius:6px;'></td>";
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";

        // ================= FOOTER: SAY, DESCRIPTION, DEBITS/CREDITS & SIGNATURES =================
        let footer = "<table class='tg' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";

        // Kolom Kiri (67%): Kotak Say & Kotak Description
        footer += "<td style='width:67%; vertical-align:top; padding:0;'>";

        // 1. Kotak Say (penuh 100% agar lurus dengan kotak Description)
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:100%; border:1px solid black; border-radius:5px; padding:3px 6px; vertical-align:middle;'><span style='font-weight:bold;'>Say :</span> " + amountToWordsEN(totalDebit) + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        // 2. Kotak Description (Cutout Label pada Border Atas)
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + "; margin-top:5px;'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:12px; height:12px; border-top:1px solid black; border-left:1px solid black; border-top-left-radius:5px; padding:0;'></td>";
        footer += "<td style='width:" + layout.descLabelWidth + "; font-weight:bold; white-space:nowrap; padding:0 3px; vertical-align:middle; line-height:1.1;'>Description</td>";
        footer += "<td style='border-top:1px solid black; border-right:1px solid black; border-top-right-radius:5px; padding:0;'></td>";
        footer += "</tr>";
        footer += "<tr>";
        footer += "<td colspan='3' style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:5px; border-bottom-right-radius:5px; padding:2px 6px 4px 6px; height:" + layout.descBoxHeight + "; vertical-align:top;'>" + memoMain + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        footer += "</td>";

        // Kolom Pemisah Tengah (2%)
        footer += "<td style='width:2%; padding:0;'></td>";

        // Kolom Kanan (31%): Kotak Debits & Credits Total
        footer += "<td style='width:31%; vertical-align:top; padding:0;'>";
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:20%; border-top:1px solid black; border-left:1px solid black; border-top-left-radius:5px; font-weight:bold; padding:2px 0 1px 6px;'>Debits</td>";
        footer += "<td style='width:6%; border-top:1px solid black; font-weight:bold; text-align:center; align:center; padding:2px 0 1px 0;'>:</td>";
        footer += "<td style='width:74%; border-top:1px solid black; border-right:1px solid black; border-top-right-radius:5px; font-weight:bold; text-align:right; align:right; padding:2px 6px 1px 2px;'>" + formatCurrency(totalDebit) + "</td>";
        footer += "</tr>";
        footer += "<tr>";
        footer += "<td style='border-bottom:1px solid black; border-left:1px solid black; border-bottom-left-radius:5px; font-weight:bold; padding:1px 0 2px 6px;'>Credits</td>";
        footer += "<td style='border-bottom:1px solid black; font-weight:bold; text-align:center; align:center; padding:1px 0 2px 0;'>:</td>";
        footer += "<td style='border-bottom:1px solid black; border-right:1px solid black; border-bottom-right-radius:5px; font-weight:bold; text-align:right; align:right; padding:1px 6px 2px 2px;'>" + formatCurrency(totalCredit) + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";
        footer += "</td>";

        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        footer += "<table class='tg' style='table-layout:fixed; width:100%; font-size:" + layout.footerFont + "; margin-top:6px;'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:33%; text-align:center; align:center;'>Dibuat Oleh</td>";
        footer += "<td style='width:34%; text-align:center; align:center;'>Diketahui Oleh</td>";
        footer += "<td style='width:33%; text-align:center; align:center;'>Disetujui Oleh</td>";
        footer += "</tr>";
        footer += "<tr style='height:" + layout.sigSpaceHeight + ";'><td colspan='3'></td></tr>";
        footer += "<tr>";
        footer += "<td style='text-align:center; align:center;'>(__________________)</td>";
        footer += "<td style='text-align:center; align:center;'>(__________________)</td>";
        footer += "<td style='text-align:center; align:center;'>(__________________)</td>";
        footer += "</tr>";
        footer += "</tbody>";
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
        xml += "<body size='" + layout.pageSize + "' font-size='" + layout.baseFont + "' style='font-family: Tahoma,sans-serif; height: " + layout.height + "; width: " + layout.width + "; margin-top:5px; margin-bottom:5px; padding-top:5px; padding-bottom:0px;' header='nlheader' header-height='" + layout.headerHeight + "' footer='nlfooter' footer-height='" + layout.footerHeight + "'>";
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