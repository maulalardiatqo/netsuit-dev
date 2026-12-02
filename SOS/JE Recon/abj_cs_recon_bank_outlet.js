/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */

define(["N/runtime", "N/log", "N/url", "N/currentRecord", "N/currency", "N/record", "N/search", "N/ui/message"],
function (runtime, log, url, currentRecord, currency, record, search, message) {

    var processMsg = null;

    function cleanSearchValue(val) {
        if (val === null || val === undefined || val === '- None -') {
            return '';
        }
        return val;
    }

    function parseDateForNetSuite(dateStr) {
        if (!dateStr || typeof dateStr !== 'string' || dateStr === '- None -') {
            return null;
        }

        var parts = dateStr.split('/');
        if (parts.length !== 3) {
            return null;
        }
        var day = parseInt(parts[0], 10);
        var month = parseInt(parts[1], 10) - 1;
        var year = parseInt(parts[2], 10);

        var dateObj = new Date(year, month, day, 12, 0, 0);

        if (
            isNaN(dateObj.getTime()) ||
            dateObj.getFullYear() !== year ||
            dateObj.getMonth() !== month ||
            dateObj.getDate() !== day
        ) {
            return null;
        }

        return dateObj;
    }

    function setButtonVisibility(isVisible) {
        var btnIds = ['custpage_btn_generate_je', 'secondarycustpage_btn_generate_je'];
        btnIds.forEach(function (id) {
            var btn = document.getElementById(id);
            if (btn) {
                btn.disabled = !isVisible;
                btn.style.display = isVisible ? '' : 'none';
            }
            var tdWrapper = document.getElementById('tdbody_' + id);
            if (tdWrapper) {
                tdWrapper.style.display = isVisible ? '' : 'none';
            }
        });
    }

    function showProcessMessage(text) {
        if (processMsg) {
            processMsg.hide();
        }
        processMsg = message.create({
            title: "Processing",
            message: text || "Generating Journal Lines... Please wait.",
            type: message.Type.INFORMATION
        });
        processMsg.show();
    }

    function calculateTotalCashSales(rawCashSales, ignoreDuplicates) {
        if (!rawCashSales || typeof rawCashSales !== 'string') {
            return 0;
        }

        var lines = rawCashSales.split(/\r?\n/);
        var total = 0;
        var processedIds = {};

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line) {
                continue;
            }

            var parts = line.split('|');
            if (parts.length < 2) {
                continue;
            }

            var cashSaleId = parts[0].trim();
            var amount = parseFloat(parts[1].trim());

            if (isNaN(amount)) {
                continue;
            }

            if (ignoreDuplicates) {
                if (processedIds[cashSaleId]) {
                    continue;
                }
                processedIds[cashSaleId] = true;
            }

            total += amount;
        }

        return Math.round(total * 100) / 100;
    }

    function pageInit(context) {
        log.debug('init masuk');
    }

    function onClickGenerate() {
        var rec = currentRecord.get();
        var date = rec.getText('trandate');
        var subsidiary = rec.getValue('subsidiary');
        var outlet = rec.getValue('custbody_abj_outlet');

        if (!date || !subsidiary || !outlet) {
            alert('Date To Recon, Subsidiary, Cash Sales to Recon and Outlet Is Mandatory');
            return false;
        }

        setButtonVisibility(false);
        showProcessMessage("Generating Journal Lines... Please wait.");

        setTimeout(function () {
            generate(rec);
        }, 300);
    }

    function generate(rec) {
        try {
            rec = rec || currentRecord.get();
            var date = rec.getText('custbody_abj_date_to_recon');
            var subsidiary = rec.getValue('subsidiary');
            var outlet = rec.getValue('custbody_abj_outlet');
            var cashSale = rec.getValue('custbody_abj_cash_sales_to_recon');

            if (!date || !subsidiary || !outlet) {
                finishProcess('Date To Recon, Subsidiary, Cash Sales to Recon and Outlet Is Mandatory');
                return false;
            }

            if (!processMsg) {
                setButtonVisibility(false);
                showProcessMessage("Generating Journal Lines... Please wait.");
            }

            var alldata = [];
            const journalentrySearchObj = search.create({
                type: "journalentry",
                settings: [{ "name": "consolidationtype", "value": "ACCTTYPE" }],
                filters: [
                    ["type", "anyof", "Journal"],
                    "AND",
                    ["customform", "anyof", "168"],
                    "AND",
                    ["custbody_sos_journal_type", "anyof", "1"],
                    "AND",
                    ["mainline", "is", "T"],
                    "AND", 
                    ["custbody_abj_id_link_reconciliation","anyof","@NONE@"],
                    "AND",
                    ["custbody_abj_date_to_recon", "on", date, date],
                    "AND",
                    ["subsidiary", "anyof", subsidiary],
                    "AND",
                    ["location", "anyof", outlet]
                ],
                columns: [
                    search.createColumn({
                        name: "internalid",
                        summary: "GROUP",
                        label: "Internal ID"
                    }),
                    search.createColumn({
                        name: "custbody_abj_date_to_recon",
                        summary: "GROUP",
                        label: "Date"
                    }),
                    search.createColumn({
                        name: "trandate",
                        summary: "GROUP",
                        label: "Date"
                    }),
                    search.createColumn({
                        name: "custbody_abj_bank_account_receipt",
                        summary: "GROUP",
                        label: "Bank Account for Receipt"
                    }),
                    search.createColumn({
                        name: "custbody_abj_total_cross_account_bank",
                        summary: "GROUP",
                        label: "Total Cross Account"
                    })
                ]
            });

            const searchResultCount = journalentrySearchObj.runPaged().count;
            console.log("journalentrySearchObj result count", searchResultCount);

            journalentrySearchObj.run().each(function (result) {
                alldata.push({
                    idJe: cleanSearchValue(result.getValue({ name: "internalid", summary: "GROUP" })),
                    dateJe: cleanSearchValue(result.getValue({ name: "custbody_abj_date_to_recon", summary: "GROUP" })),
                    bankId: cleanSearchValue(result.getValue({ name: "custbody_abj_bank_account_receipt", summary: "GROUP" })),
                    tranDate: cleanSearchValue(result.getValue({ name: "trandate", summary: "GROUP" })),
                    totalAmt: cleanSearchValue(result.getValue({ name: "custbody_abj_total_cross_account_bank", summary: "GROUP" }))
                });
                return true;
            });

            console.log('alldata', alldata);

            var reconSublistId = 'recmachcustrecord_abj_id_reconciliation_link';
            var totalJEamount = 0;

            function finalizeHeaderAndLines() {
                try {
                    var totalAmtCashsale = calculateTotalCashSales(cashSale);
                    console.log('totalAmtCashsale', totalAmtCashsale);

                    rec.setValue({
                        fieldId: "custbody_abj_total_bank_amount",
                        value: totalJEamount
                    });
                    rec.setValue({
                        fieldId: "custbody_abj_total_cash_sales_amount",
                        value: totalAmtCashsale
                    });

                    var different = Math.round((Number(totalJEamount) - Number(totalAmtCashsale)) * 100) / 100;
                    rec.setValue({
                        fieldId: "custbody_abj_difference_reconciliation",
                        value: different
                    });

                    if (different === 0) {
                        rec.selectNewLine({ sublistId: "line" });
                        rec.setCurrentSublistValue({
                            sublistId: "line",
                            fieldId: "account",
                            value: 852,
                            forceSyncSourcing: true
                        });
                        rec.setCurrentSublistValue({
                            sublistId: "line",
                            fieldId: "debit",
                            value: 0,
                            forceSyncSourcing: true
                        });
                        rec.commitLine({ sublistId: "line" });

                        rec.selectNewLine({ sublistId: "line" });
                        rec.setCurrentSublistValue({
                            sublistId: "line",
                            fieldId: "account",
                            value: 852,
                            forceSyncSourcing: true
                        });
                        rec.setCurrentSublistValue({
                            sublistId: "line",
                            fieldId: "credit",
                            value: 0,
                            forceSyncSourcing: true
                        });
                        rec.commitLine({ sublistId: "line" });
                    }

                    finishProcess();
                } catch (finErr) {
                    console.log('error finalize', finErr);
                    finishProcess("Error: " + finErr.message);
                }
            }

            function processReconLines(index) {
               try {
                    if (index >= alldata.length) {
                        finalizeHeaderAndLines();
                        return;
                    }

                    var data = alldata[index];
                    var idJe = data.idJe;
                    var rawTranDate = data.tranDate;
                    var tranDate = rawTranDate ? parseDateForNetSuite(rawTranDate) : null;
                    var dJ = data.dateJe;
                    var dateJe = dJ ? parseDateForNetSuite(dJ) : null;
                    var bankId = data.bankId;
                    var totalAmount = data.totalAmt ? Number(data.totalAmt) : 0;
                    if (isNaN(totalAmount)) {
                        totalAmount = 0;
                    }

                    totalJEamount = Math.round((Number(totalJEamount) + totalAmount) * 100) / 100;

                    rec.selectNewLine({ sublistId: reconSublistId });

                    if (idJe) {
                        rec.setCurrentSublistValue({
                            sublistId: reconSublistId,
                            fieldId: 'custrecord_abj_id_journal_entry',
                            value: idJe,
                            forceSyncSourcing: true
                        });
                    }

                    if (dateJe) {
                        rec.setCurrentSublistValue({
                            sublistId: reconSublistId,
                            fieldId: 'custrecord_abj_date_to_recon_draft_cash',
                            value: dateJe,
                            forceSyncSourcing: true
                        }); 
                    }

                    if (tranDate) {
                        console.log('tranDate parsed', tranDate);
                        rec.setCurrentSublistValue({
                            sublistId: reconSublistId,
                            fieldId: 'custrecord_abj_date_cash_receipt',
                            value: tranDate,
                            forceSyncSourcing: true
                        });
                    }
                   

                    if (bankId) {
                        rec.setCurrentSublistValue({
                            sublistId: reconSublistId,
                            fieldId: 'custrecord_abj_list_bank_account',
                            value: bankId,
                            forceSyncSourcing: true
                        });
                    }

                    rec.setCurrentSublistValue({
                        sublistId: reconSublistId,
                        fieldId: 'custrecord_abj_amount_cash_receipt',
                        value: totalAmount,
                        forceSyncSourcing: true
                    });


                    // Tunggu proses lookup Popup List UI selesai sebelum commitLine
                    setTimeout(function () {
                        try {
                            var countBefore = rec.getLineCount({ sublistId: reconSublistId });
                            rec.commitLine({ sublistId: reconSublistId });
                            var countAfter = rec.getLineCount({ sublistId: reconSublistId });

                            console.log('Status commit baris ke-' + (index + 1), {
                                idJe: idJe,
                                countBefore: countBefore,
                                countAfter: countAfter,
                                isCommitted: countAfter !== countBefore
                            });

                            setTimeout(function () {
                                processReconLines(index + 1);
                            }, 50);
                        } catch (commitErr) {
                            console.log('error commitLine', commitErr);
                            finishProcess("Error commit line: " + commitErr.message);
                        }
                    }, 120);

                } catch (lineErr) {
                    console.log('error set line', lineErr);
                    finishProcess("Error set line: " + lineErr.message);
                }
            }

            if (alldata.length !== 0) {
                processReconLines(0);
            } else {
                finalizeHeaderAndLines();
            }

        } catch (e) {
            console.log('error', e);
            finishProcess("Error: " + e.message);
        }
    }

    function finishProcess(msg) {
        if (processMsg) {
            processMsg.hide();
            processMsg = null;
        }
        setButtonVisibility(true);
        if (msg) {
            alert(msg);
        }
    }

    return {
        pageInit: pageInit,
        generate: generate,
        onClickGenerate: onClickGenerate,
        finishProcess: finishProcess
    };
});