/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
 * @NModuleScope SameAccount
 */
define(['N/url', 'N/currentRecord', 'N/ui/dialog'], (url, currentRecord, dialog) => {

    const FIELD_IDS = {
        FILTER_SUBSIDIARY: 'custpage_filter_subsidiary',
        FILTER_STATUS: 'custpage_filter_status',
        FILTER_TYPE: 'custpage_filter_type',
        SUBLIST_ASSETS: 'custpage_sublist_assets',
        COL_CHECKBOX: 'custpage_col_checkbox',
        COL_QTY: 'custpage_col_qty'
    };

    /**
     * Inisialisasi halaman
     * @param {Object} context
     */
    const pageInit = (context) => {
        // Mencegah popup peringatan "Leave site?" saat user menekan tombol Search
        window.onbeforeunload = null;
    };

    /**
     * Otomatis mencentang baris jika user mengubah nilai NO OF LABEL menjadi >= 1
     * @param {Object} context
     */
    const fieldChanged = (context) => {
        if (context.sublistId !== FIELD_IDS.SUBLIST_ASSETS || context.fieldId !== FIELD_IDS.COL_QTY) {
            return;
        }

        const rec = context.currentRecord;
        const qty = parseInt(rec.getCurrentSublistValue({
            sublistId: FIELD_IDS.SUBLIST_ASSETS,
            fieldId: FIELD_IDS.COL_QTY
        }), 10);

        if (!Number.isNaN(qty) && qty >= 1) {
            rec.setCurrentSublistValue({
                sublistId: FIELD_IDS.SUBLIST_ASSETS,
                fieldId: FIELD_IDS.COL_CHECKBOX,
                value: true,
                ignoreFieldChange: true
            });
        }
    };

    /**
     * Validasi sebelum form di-submit untuk Print PDF
     * @param {Object} context
     * @returns {boolean}
     */
    const saveRecord = (context) => {
        const rec = context.currentRecord;
        const lineCount = rec.getLineCount({ sublistId: FIELD_IDS.SUBLIST_ASSETS });
        let selectedCount = 0;

        for (let i = 0; i < lineCount; i++) {
            const isChecked = rec.getSublistValue({
                sublistId: FIELD_IDS.SUBLIST_ASSETS,
                fieldId: FIELD_IDS.COL_CHECKBOX,
                line: i
            });

            if (isChecked === true || isChecked === 'T') {
                const qty = parseInt(rec.getSublistValue({
                    sublistId: FIELD_IDS.SUBLIST_ASSETS,
                    fieldId: FIELD_IDS.COL_QTY,
                    line: i
                }), 10);

                if (Number.isNaN(qty) || qty < 1) {
                    dialog.alert({
                        title: 'Validasi Input',
                        message: `Baris ke-${i + 1}: "No of Label" harus bernilai minimal 1.`
                    });
                    return false;
                }

                selectedCount++;
            }
        }

        if (selectedCount === 0) {
            dialog.alert({
                title: 'Peringatan',
                message: 'Silakan centang minimal satu asset sebelum melakukan Print.'
            });
            return false;
        }

        // Membuka hasil PDF di tab baru agar halaman filter tetap terjaga
        const mainForm = document.forms['main_form'];
        if (mainForm) {
            mainForm.target = '_blank';
            setTimeout(() => {
                mainForm.target = '_self';
            }, 500);
        }

        return true;
    };

    /**
     * Handler tombol Search: memuat ulang Suitelet dengan parameter filter
     */
    const onSearch = () => {
        const rec = currentRecord.get();

        const subsidiary = rec.getValue({ fieldId: FIELD_IDS.FILTER_SUBSIDIARY }) || '';
        const assetStatus = rec.getValue({ fieldId: FIELD_IDS.FILTER_STATUS }) || '';
        const assetType = rec.getValue({ fieldId: FIELD_IDS.FILTER_TYPE }) || '';

        const currentUrl = new URL(window.location.href);
        const scriptId = currentUrl.searchParams.get('script');
        const deployId = currentUrl.searchParams.get('deploy');

        const targetUrl = url.resolveScript({
            scriptId: scriptId,
            deploymentId: deployId,
            params: {
                subsidiary: subsidiary,
                assetStatus: assetStatus,
                assetType: assetType
            }
        });

        window.onbeforeunload = null;
        window.location.href = targetUrl;
    };

    /**
     * Handler tombol Mark All & Unmark All
     * @param {boolean} shouldCheck
     */
    const onMarkAll = (shouldCheck) => {
        const rec = currentRecord.get();
        const lineCount = rec.getLineCount({ sublistId: FIELD_IDS.SUBLIST_ASSETS });

        for (let i = 0; i < lineCount; i++) {
            rec.selectLine({
                sublistId: FIELD_IDS.SUBLIST_ASSETS,
                line: i
            });

            rec.setCurrentSublistValue({
                sublistId: FIELD_IDS.SUBLIST_ASSETS,
                fieldId: FIELD_IDS.COL_CHECKBOX,
                value: shouldCheck,
                ignoreFieldChange: true
            });

            rec.commitLine({
                sublistId: FIELD_IDS.SUBLIST_ASSETS
            });
        }
    };

    return {
        pageInit,
        fieldChanged,
        saveRecord,
        onSearch,
        onMarkAll
    };
});