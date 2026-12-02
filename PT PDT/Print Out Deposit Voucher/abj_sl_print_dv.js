/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 */
define(["N/render", "N/search", "N/record", "N/log", "N/file", "N/http", 'N/config', 'N/format', 'N/email', 'N/runtime'],
function(render, search, record, log, file, http, config, format, email, runtime) {

    const PAGE_CONFIG = {
        A4: {
            width: '21cm',
            height: '29.7cm',
            baseFont: '10',
            headerFont: '9.5px',
            titleFont: '18px',
            tableFont: '9px',
            summaryFont: '9.5px',
            footerFont: '9px',
            cellPadding: '3px 5px',
            metaPadding: '2px 6px',
            headerHeight: '15.5%',
            footerHeight: '16.5%',
            logoWidth: '24%',
            minTableBodyHeight: 565,
            lineEstHeight: 15,
            sayBoxHeight: '24px',
            memoLabelWidth: '36px',
            memoBoxHeight: '64px',
            sigSpaceHeight: '48px',
            sigMarginTop: '6px',
            sigLine: '(_____________)'
        },
        A5: {
            width: '14.8cm',
            height: '21cm',
            baseFont: '7',
            headerFont: '6.5px',
            titleFont: '13px',
            tableFont: '6.5px',
            summaryFont: '7px',
            footerFont: '6.5px',
            cellPadding: '1.5px 2.5px',
            metaPadding: '1.5px 4px',
            headerHeight: '17.5%',
            footerHeight: '18.5%',
            logoWidth: '24%',
            minTableBodyHeight: 355,
            lineEstHeight: 11,
            sayBoxHeight: '18px',
            memoLabelWidth: '28px',
            memoBoxHeight: '45px',
            sigSpaceHeight: '34px',
            sigMarginTop: '4px',
            sigLine: '(____________)'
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

        const rawWords = convertIntegerPart(rawInt).toLowerCase();
        const mainWords = rawWords.charAt(0).toUpperCase() + rawWords.slice(1);
        const centsStr = rawDec ? rawDec.padEnd(2, '0').slice(0, 2) : '00';
        const centsNum = Number(centsStr);

        const result = [];
        if (isNegative && (mainWords !== 'Zero' || centsNum > 0)) {
            result.push('Minus');
        }

        result.push(mainWords);
        if (currency) result.push(currency);

        if (centsNum > 0) {
            result.push(`and ${centsStr}/100`);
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

        log.debug('Params', { recid: recid, size: sizeParam });
        if (!recid) {
            return;
        }

        const depositSearchObj = search.create({
            type: "deposit",
            settings: [{ "name": "consolidationtype", "value": "ACCTTYPE" }],
            filters: [
                ["type", "anyof", "Deposit"],
                "AND",
                ["internalid", "anyof", recid],
                "AND",
                ["cogs", "is", "F"],
                "AND",
                ["taxline", "is", "F"],
                "AND",
                ["mainline", "is", "F"]
            ],
            columns: [
                search.createColumn({ name: "tranid", label: "Document Number" }),
                search.createColumn({ name: "trandate", label: "Date" }),
                search.createColumn({ name: "subsidiary", label: "Subsidiary" }),
                search.createColumn({ name: "accountmain", label: "Account (Main)" }),
                search.createColumn({ name: "total", label: "Amount (Transaction Total)" }),
                search.createColumn({ name: "exchangerate", label: "Exchange Rate" }),
                search.createColumn({ name: "currency", label: "Currency" }),
                search.createColumn({ name: "custbody_stc_tipe_deposit", label: "Deposit Type" }),
                search.createColumn({ name: "number", join: "account", label: "Number" }),
                search.createColumn({ name: "name", join: "account", label: "Name" }),
                search.createColumn({ name: "amount", label: "Amount" }),
                search.createColumn({ name: "memo", label: "Memo" }),
                search.createColumn({ name: "department", label: "Department" }),
                search.createColumn({ name: "memomain", label: "Memo (Main)" }),
                search.createColumn({ name: "createdby", label: "Created By" })
            ]
        });

        let subsId = '';
        let docNumb = '';
        let trandate = '';
        let depositTo = '';
        let totalAmount = 0;
        let exchangeRate = '';
        let currencyId = '';
        let currencySymbol = '';
        let memoMain = '';
        let sumLineAmount = 0;
        const allDataLine = [];
        let isHeaderLoaded = false;

        depositSearchObj.run().each(function(result) {
            if (!isHeaderLoaded) {
                subsId = result.getValue({ name: "subsidiary" });
                docNumb = escapeXmlSymbols(result.getValue({ name: "tranid" })) || '';
                trandate = result.getValue({ name: "trandate" });
                depositTo = escapeXmlSymbols(result.getText({ name: "accountmain" })) || '';
                totalAmount = parseFloat(result.getValue({ name: "total" })) || 0;
                exchangeRate = escapeXmlSymbols(result.getValue({ name: "exchangerate" })) || '1';
                currencyId = result.getValue({ name: "currency" });
                currencySymbol = escapeXmlSymbols(result.getText({ name: "currency" })) || '';
                memoMain = escapeXmlSymbols(result.getValue({ name: "memomain" })) || '';
                isHeaderLoaded = true;
            }

            const rawAccName = result.getValue({ name: "name", join: "account" }) || '';
            const rawMemo = result.getValue({ name: "memo" }) || '';

            const accNumber = escapeXmlSymbols(result.getValue({ name: "number", join: "account" })) || '';
            const accName = escapeXmlSymbols(rawAccName);
            const amount = parseFloat(result.getValue({ name: "amount" })) || 0;
            const memo = escapeXmlSymbols(rawMemo);
            const departmentName = escapeXmlSymbols(result.getText({ name: "department" })) || '';

            sumLineAmount += amount;

            allDataLine.push({
                accNumber: accNumber,
                accName: accName,
                amount: amount,
                memo: memo,
                departmentName: departmentName,
                estLines: Math.max(1, Math.ceil(rawAccName.length / 32), Math.ceil(rawMemo.length / 28))
            });

            return true;
        });

        log.debug('allDataLine', allDataLine);

        if (!totalAmount && sumLineAmount) {
            totalAmount = sumLineAmount;
        }

        if (trandate) {
            trandate = formatToDDMMMYYYY(trandate);
        }

        if (currencyId) {
            try {
                const currRec = record.load({
                    type: "currency",
                    id: currencyId,
                    isDynamic: false
                });
                const sym = currRec.getValue('symbol');
                if (sym) {
                    currencySymbol = escapeXmlSymbols(sym);
                }
            } catch (e) {
                log.debug('Currency symbol fallback', e.message);
            }
        }

        const currPrefix = currencySymbol ? currencySymbol + ' ' : '';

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

        // ================= HEADER (Persentase Kolom: 25% | 25% | 10% | 15% | 10% | 15%) =================
        // ================= HEADER (Logo Kiri 50% | Judul & Kotak Metadata Kanan 50%) =================
        let header = "<table class='tg' width='100%' style='table-layout:fixed; font-size:" + layout.headerFont + ";'>";
        header += "<tbody>";
        header += "<tr>";
        header += "<td style='width:25%; vertical-align:top; padding:0;'>" + logoTag + "</td>";
        header += "<td style='width:25%; padding:0;'></td>";
        header += "<td style='width:50%; vertical-align:top; padding:0;'>";

        // Nested Table untuk Judul & Kotak Metadata (Tanpa <div> & Garis Solid Rapi)
        header += "<table class='tg-round' width='100%' style='table-layout:fixed; font-size:" + layout.headerFont + ";'>";
        header += "<tbody>";
        header += "<tr>";
        header += "<td style='width:50%; padding:0;'></td>";
        header += "<td style='width:50%; padding:0;'></td>";
        header += "</tr>";

        // Judul Deposit Voucher
        header += "<tr>";
        header += "<td colspan='2' style='font-weight:bold; font-size:" + layout.titleFont + "; text-align:center; align:center; padding:0 0 4px 0;'>Deposit Voucher</td>";
        header += "</tr>";

        // Baris 1: Date | Voucher
        header += "<tr>";
        header += "<td style='border-top:1px solid black; border-left:1px solid black; border-right:1px solid black; border-top-left-radius:6px; font-weight:bold; padding:3px 6px 0 6px;'>Date</td>";
        header += "<td style='border-top:1px solid black; border-right:1px solid black; border-top-right-radius:6px; font-weight:bold; padding:3px 6px 0 6px;'>Voucher</td>";
        header += "</tr>";
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + (trandate || "&#160;") + "</td>";
        header += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + (docNumb || "&#160;") + "</td>";
        header += "</tr>";

        // Baris 2: Deposit To | Amount
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-right:1px solid black; font-weight:bold; padding:3px 6px 0 6px;'>Deposit To</td>";
        header += "<td style='border-right:1px solid black; font-weight:bold; padding:3px 6px 0 6px;'>Amount</td>";
        header += "</tr>";
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + (depositTo || "&#160;") + "</td>";
        header += "<td style='border-right:1px solid black; border-bottom:1px solid black; font-weight:bold; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + currPrefix + formatCurrency(totalAmount) + "</td>";
        header += "</tr>";

        // Baris 3: Rate | Currency
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-right:1px solid black; font-weight:bold; padding:3px 6px 0 6px;'>Rate</td>";
        header += "<td style='border-right:1px solid black; font-weight:bold; padding:3px 6px 0 6px;'>Currency</td>";
        header += "</tr>";
        header += "<tr>";
        header += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:6px; font-weight:bold; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + (exchangeRate || "&#160;") + "</td>";
        header += "<td style='border-right:1px solid black; border-bottom:1px solid black; border-bottom-right-radius:6px; font-weight:bold; text-align:center; align:center; padding:1px 6px 3px 6px;'>" + (currencySymbol || "&#160;") + "</td>";
        header += "</tr>";

        header += "</tbody>";
        header += "</table>";

        header += "</td>";
        header += "</tr>";
        header += "</tbody>";
        header += "</table>";

        // ================= BODY: FULL-HEIGHTMAIN TABLE (Persentase Kolom: 20% | 30% | 15% | 25% | 10%) =================
        let body = "<table class='tg-round' width='100%' style='table-layout:fixed; font-size:" + layout.tableFont + ";'>";
        body += "<tbody>";

        body += "<tr>";
        body += "<td style='width:20%; border:1px solid black; border-right:none; border-top-left-radius:6px; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Account No.</td>";
        body += "<td style='width:30%; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Account Name</td>";
        body += "<td style='width:15%; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Amount</td>";
        body += "<td style='width:25%; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Memo</td>";
        body += "<td style='width:10%; border:1px solid black; border-top-right-radius:6px; padding:" + layout.cellPadding + "; text-align:center; align:center; font-weight:bold;'>Department</td>";
        body += "</tr>";

        let totalEstLines = 0;
        allDataLine.forEach(data => {
            totalEstLines += data.estLines;
            body += "<tr>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.accNumber + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.accName + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; text-align:right; align:right; white-space:nowrap; vertical-align:top;'>" + currPrefix + formatCurrency(data.amount) + "</td>";
            body += "<td style='border-left:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.memo + "</td>";
            body += "<td style='border-left:1px solid black; border-right:1px solid black; padding:" + layout.cellPadding + "; vertical-align:top;'>" + data.departmentName + "</td>";
            body += "</tr>";
        });

        // Spacer Row memanjangkan garis tabel hingga rapat ke bagian footer
        const estimatedUsed = (totalEstLines * layout.lineEstHeight) + (allDataLine.length * 6);
        const spacerHeight = Math.max(12, layout.minTableBodyHeight - estimatedUsed);

        body += "<tr style='height:" + spacerHeight + "px;'>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:6px;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-bottom:1px solid black;'></td>";
        body += "<td style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; border-bottom-right-radius:6px;'></td>";
        body += "</tr>";

        body += "</tbody>";
        body += "</table>";

        // ================= FOOTER: SAY, SIGNATURES, TOTAL DEPOSIT & MEMO =================
        let footer = "<table class='tg' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";

        // KOLOM KIRI (52%): Kotak Say + 4 Kolom Tanda Tangan (25% | 25% | 25% | 25%)
        footer += "<td style='width:52%; vertical-align:top; padding:0;'>";

        // 1. Kotak Say
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:10%; font-weight:bold; vertical-align:top; padding:2px 0;'>Say</td>";
        footer += "<td style='width:90%; border:1px solid black; border-radius:5px; padding:2px 6px; height:" + layout.sayBoxHeight + "; vertical-align:top;'>: " + amountToWordsEN(totalAmount) + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        // 2. 4 Kolom Tanda Tangan (Persentase Kolom: 25% | 25% | 25% | 25%)
        footer += "<table class='tg' style='table-layout:fixed; width:100%; font-size:" + layout.footerFont + "; margin-top:" + layout.sigMarginTop + ";'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:25%; text-align:center; align:center;'>Dibuat oleh</td>";
        footer += "<td style='width:25%; text-align:center; align:center;'>Diketahui oleh</td>";
        footer += "<td style='width:25%; text-align:center; align:center;'>Disetujui oleh</td>";
        footer += "<td style='width:25%; text-align:center; align:center;'>Diterima oleh</td>";
        footer += "</tr>";
        footer += "<tr style='height:" + layout.sigSpaceHeight + ";'><td colspan='4'></td></tr>";
        footer += "<tr>";
        footer += "<td style='text-align:center; align:center; white-space:nowrap;'>" + layout.sigLine + "</td>";
        footer += "<td style='text-align:center; align:center; white-space:nowrap;'>" + layout.sigLine + "</td>";
        footer += "<td style='text-align:center; align:center; white-space:nowrap;'>" + layout.sigLine + "</td>";
        footer += "<td style='text-align:center; align:center; white-space:nowrap;'>" + layout.sigLine + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        footer += "</td>";

        // PEMISAH TENGAH (2%)
        footer += "<td style='width:2%; padding:0;'></td>";

        // KOLOM KANAN (46%): Kotak Total Deposit + Kotak Memo (Cutout Label)
        footer += "<td style='width:46%; vertical-align:top; padding:0;'>";

        // 1. Kotak Total Deposit
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + ";'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:45%; border-top:1px solid black; border-bottom:1px solid black; border-left:1px solid black; border-top-left-radius:5px; border-bottom-left-radius:5px; font-weight:bold; padding:3px 4px 3px 8px;'>Total Deposit :</td>";
        footer += "<td style='width:55%; border-top:1px solid black; border-bottom:1px solid black; border-right:1px solid black; border-top-right-radius:5px; border-bottom-right-radius:5px; font-weight:bold; text-align:right; align:right; white-space:nowrap; padding:3px 8px 3px 4px;'>" + currPrefix + formatCurrency(totalAmount) + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        // 2. Kotak Memo (Cutout Label pada Border Atas)
        footer += "<table class='tg-round' style='table-layout:fixed; width:100%; font-size:" + layout.summaryFont + "; margin-top:5px;'>";
        footer += "<tbody>";
        footer += "<tr>";
        footer += "<td style='width:12px; height:5px; border-top:1px solid black; border-left:1px solid black; border-top-left-radius:5px; padding:0;'></td>";
        footer += "<td style='width:" + layout.memoLabelWidth + "; font-weight:bold; white-space:nowrap; padding:0 3px; vertical-align:middle; line-height:1;'>Memo</td>";
        footer += "<td style='border-top:1px solid black; border-right:1px solid black; border-top-right-radius:5px; padding:0;'></td>";
        footer += "</tr>";
        footer += "<tr>";
        footer += "<td colspan='3' style='border-left:1px solid black; border-right:1px solid black; border-bottom:1px solid black; border-bottom-left-radius:5px; border-bottom-right-radius:5px; padding:2px 6px 4px 6px; height:" + layout.memoBoxHeight + "; vertical-align:top;'>" + memoMain + "</td>";
        footer += "</tr>";
        footer += "</tbody>";
        footer += "</table>";

        footer += "</td>";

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
        xml += "<body font-size='" + layout.baseFont + "' style='font-family: Tahoma,sans-serif; height: " + layout.height + "; width: " + layout.width + "; margin-top:5px; margin-bottom:10px; padding-top:5px;' header='nlheader' header-height='" + layout.headerHeight + "' footer='nlfooter' footer-height='" + layout.footerHeight + "'>";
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