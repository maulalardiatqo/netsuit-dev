/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
 * @NModuleScope SameAccount
 */
define([
    'N/ui/serverWidget',
    'N/search',
    'N/render',
    'N/file',
    'N/xml',
    'N/log'
], (serverWidget, search, render, file, xml, log) => {

    const CLIENT_SCRIPT_PATH = './abj_cs_print_asset_qr.js';

    const FIELD_IDS = {
        FILTER_SUBSIDIARY: 'custpage_filter_subsidiary',
        FILTER_STATUS: 'custpage_filter_status',
        FILTER_TYPE: 'custpage_filter_type',
        BTN_SEARCH: 'custpage_btn_search',
        BTN_MARK_ALL: 'custpage_btn_mark_all',
        BTN_UNMARK_ALL: 'custpage_btn_unmark_all',
        SUBLIST_ASSETS: 'custpage_sublist_assets',
        COL_CHECKBOX: 'custpage_col_checkbox',
        COL_ID: 'custpage_col_id',
        COL_NAME: 'custpage_col_name',
        COL_ASSET_TYPE: 'custpage_col_asset_type',
        COL_QTY: 'custpage_col_qty',
        COL_QR_FILE_ID: 'custpage_col_qr_file_id'
    };

    const RECORD_TYPES = {
        FAM_ASSET: 'customrecord_ncfar_asset',
        ASSET_TYPE: 'customrecord_ncfar_assettype',
        ASSET_STATUS: 'customlist_ncfar_assetstatus' // Sesuaikan jika menggunakan custom list/record berbeda
    };

    /**
     * Entry point Suitelet
     * @param {Object} context
     */
    const onRequest = (context) => {
        try {
            if (context.request.method === 'GET') {
                handleGetRequest(context);
            } else {
                handlePostRequest(context);
            }
        } catch (error) {
            log.error({ title: 'Suitelet Error', details: error });
            context.response.write(`Terjadi kesalahan sistem: ${error.message}`);
        }
    };

    /**
     * Menangani render halaman filter & tabel daftar aset
     * @param {Object} context
     */
    const handleGetRequest = (context) => {
        const params = context.request.parameters;
        const filterValues = {
            subsidiary: params.subsidiary || '',
            assetStatus: params.assetStatus || '',
            assetType: params.assetType || ''
        };

        const form = buildFilterForm(filterValues);
        const sublist = buildAssetSublist(form);
        const assetList = fetchAssetsWithQr(filterValues);

        populateAssetSublist(sublist, assetList);

        context.response.writePage(form);
    };

    /**
     * Menangani proses generate PDF QR Code saat tombol Print ditekan
     * @param {Object} context
     */
    const handlePostRequest = (context) => {
        const selectedLabels = extractSelectedLabels(context.request);

        if (selectedLabels.length === 0) {
            context.response.write('Tidak ada asset yang dipilih untuk dicetak.');
            return;
        }

        const pdfFile = generateQrPdf(selectedLabels);
        context.response.writeFile({
            file: pdfFile,
            isInline: true
        });
    };

    /**
     * Membangun Form utama, Filter Fields, dan Action Buttons
     * @param {Object} filterValues
     * @returns {serverWidget.Form}
     */
    const buildFilterForm = (filterValues) => {
        const form = serverWidget.createForm({
            title: 'Print Asset QR Code'
        });

        form.clientScriptModulePath = CLIENT_SCRIPT_PATH;

        const filterGroup = form.addFieldGroup({
            id: 'custpage_grp_filter',
            label: 'Filter Criteria'
        });

        const subsidiaryField = form.addField({
            id: FIELD_IDS.FILTER_SUBSIDIARY,
            type: serverWidget.FieldType.SELECT,
            label: 'Subsidiary',
            source: 'subsidiary',
            container: 'custpage_grp_filter'
        });
        if (filterValues.subsidiary) {
            subsidiaryField.defaultValue = filterValues.subsidiary;
        }

        const statusField = form.addField({
            id: FIELD_IDS.FILTER_STATUS,
            type: serverWidget.FieldType.SELECT,
            label: 'Asset Status',
            source: RECORD_TYPES.ASSET_STATUS,
            container: 'custpage_grp_filter'
        });
        if (filterValues.assetStatus) {
            statusField.defaultValue = filterValues.assetStatus;
        }

        const typeField = form.addField({
            id: FIELD_IDS.FILTER_TYPE,
            type: serverWidget.FieldType.SELECT,
            label: 'Asset Type',
            source: RECORD_TYPES.ASSET_TYPE,
            container: 'custpage_grp_filter'
        });
        if (filterValues.assetType) {
            typeField.defaultValue = filterValues.assetType;
        }

        // Action Buttons
        form.addSubmitButton({
            label: 'Print'
        });

        form.addButton({
            id: FIELD_IDS.BTN_SEARCH,
            label: 'Search',
            functionName: 'onSearch'
        });

        form.addButton({
            id: FIELD_IDS.BTN_MARK_ALL,
            label: 'Mark All',
            functionName: 'onMarkAll(true)'
        });

        form.addButton({
            id: FIELD_IDS.BTN_UNMARK_ALL,
            label: 'Unmark All',
            functionName: 'onMarkAll(false)'
        });

        return form;
    };

    /**
     * Membangun Sublist tabel data aset
     * @param {serverWidget.Form} form
     * @returns {serverWidget.Sublist}
     */
    const buildAssetSublist = (form) => {
        const sublist = form.addSublist({
            id: FIELD_IDS.SUBLIST_ASSETS,
            type: serverWidget.SublistType.LIST,
            label: 'Asset List (With QR Image)'
        });

        sublist.addField({
            id: FIELD_IDS.COL_CHECKBOX,
            type: serverWidget.FieldType.CHECKBOX,
            label: 'Print'
        });

        sublist.addField({
            id: FIELD_IDS.COL_ID,
            type: serverWidget.FieldType.TEXT,
            label: 'ID'
        });

        sublist.addField({
            id: FIELD_IDS.COL_NAME,
            type: serverWidget.FieldType.TEXT,
            label: 'Name'
        });

        sublist.addField({
            id: FIELD_IDS.COL_ASSET_TYPE,
            type: serverWidget.FieldType.TEXT,
            label: 'Asset Type'
        });

        const qtyField = sublist.addField({
            id: FIELD_IDS.COL_QTY,
            type: serverWidget.FieldType.INTEGER,
            label: 'No of Label'
        });
        qtyField.updateDisplayType({
            displayType: serverWidget.FieldDisplayType.ENTRY
        });

        const qrFileIdField = sublist.addField({
            id: FIELD_IDS.COL_QR_FILE_ID,
            type: serverWidget.FieldType.TEXT,
            label: 'QR File ID'
        });
        qrFileIdField.updateDisplayType({
            displayType: serverWidget.FieldDisplayType.HIDDEN
        });

        return sublist;
    };

    /**
     * Mengambil data FAM Asset yang memiliki custrecord_abj_qr_image
     * @param {Object} filterValues
     * @returns {Array<Object>}
     */
    const fetchAssetsWithQr = (filterValues) => {
        const filters = [
            ['custrecord_abj_qr_image', 'noneof', '@NONE@']
        ];

        if (filterValues.subsidiary) {
            filters.push('AND', ['custrecord_assetsubsidiary', 'anyof', filterValues.subsidiary]);
        }

        if (filterValues.assetStatus) {
            filters.push('AND', ['custrecord_assetstatus', 'anyof', filterValues.assetStatus]);
        }

        if (filterValues.assetType) {
            filters.push('AND', ['custrecord_assettype', 'anyof', filterValues.assetType]);
        }

        const famAssetSearch = search.create({
            type: RECORD_TYPES.FAM_ASSET,
            filters: filters,
            columns: [
                search.createColumn({ name: 'custrecord_assetsubsidiary' }),
                search.createColumn({ name: 'custrecord_assettype' }),
                search.createColumn({ name: 'custrecord_assetstatus' }),
                search.createColumn({ name: 'custrecord_abj_qr_image' }),
                search.createColumn({ name: 'name', sort: search.Sort.ASC }),
                search.createColumn({ name: 'altname' })
            ]
        });

        const results = [];
        const pagedData = famAssetSearch.runPaged({ pageSize: 1000 });

        pagedData.pageRanges.forEach((pageRange) => {
            const page = pagedData.fetch({ index: pageRange.index });
            page.data.forEach((row) => {
                results.push({
                    id: row.getValue({ name: 'name' }) || '',
                    name: row.getValue({ name: 'altname' }) || '',
                    assetType: row.getText({ name: 'custrecord_assettype' }) || '',
                    qrFileId: row.getValue({ name: 'custrecord_abj_qr_image' }) || ''
                });
            });
        });

        return results;
    };

    /**
     * Mengisi baris sublist dengan hasil pencarian
     * @param {serverWidget.Sublist} sublist
     * @param {Array<Object>} assetList
     */
    const populateAssetSublist = (sublist, assetList) => {
        assetList.forEach((asset, index) => {
            sublist.setSublistValue({
                id: FIELD_IDS.COL_CHECKBOX,
                line: index,
                value: 'F'
            });

            if (asset.id) {
                sublist.setSublistValue({
                    id: FIELD_IDS.COL_ID,
                    line: index,
                    value: asset.id
                });
            }

            if (asset.name) {
                sublist.setSublistValue({
                    id: FIELD_IDS.COL_NAME,
                    line: index,
                    value: asset.name
                });
            }

            if (asset.assetType) {
                sublist.setSublistValue({
                    id: FIELD_IDS.COL_ASSET_TYPE,
                    line: index,
                    value: asset.assetType
                });
            }

            sublist.setSublistValue({
                id: FIELD_IDS.COL_QTY,
                line: index,
                value: '1'
            });

            if (asset.qrFileId) {
                sublist.setSublistValue({
                    id: FIELD_IDS.COL_QR_FILE_ID,
                    line: index,
                    value: String(asset.qrFileId)
                });
            }
        });
    };

    /**
     * Mengekstrak baris yang dicentang beserta jumlah cetakan (NO OF LABEL)
     * @param {Object} request
     * @returns {Array<Object>}
     */
    const extractSelectedLabels = (request) => {
        const lineCount = request.getLineCount({ group: FIELD_IDS.SUBLIST_ASSETS });
        const labelsToPrint = [];
        const fileCache = new Map();

        for (let i = 0; i < lineCount; i++) {
            const isChecked = request.getSublistValue({
                group: FIELD_IDS.SUBLIST_ASSETS,
                name: FIELD_IDS.COL_CHECKBOX,
                line: i
            });

            if (isChecked !== 'T') {
                continue;
            }

            const assetId = request.getSublistValue({
                group: FIELD_IDS.SUBLIST_ASSETS,
                name: FIELD_IDS.COL_ID,
                line: i
            }) || '';

            const assetName = request.getSublistValue({
                group: FIELD_IDS.SUBLIST_ASSETS,
                name: FIELD_IDS.COL_NAME,
                line: i
            }) || '';

            const qrFileId = request.getSublistValue({
                group: FIELD_IDS.SUBLIST_ASSETS,
                name: FIELD_IDS.COL_QR_FILE_ID,
                line: i
            });

            const rawQty = parseInt(request.getSublistValue({
                group: FIELD_IDS.SUBLIST_ASSETS,
                name: FIELD_IDS.COL_QTY,
                line: i
            }), 10);

            const copyCount = Number.isNaN(rawQty) || rawQty < 1 ? 1 : rawQty;

            if (!qrFileId) {
                continue;
            }

            const imageDataUri = getImageDataUri(qrFileId, fileCache);
            if (!imageDataUri) {
                continue;
            }

            const displayLabel = assetName ? `${assetId} - ${assetName}` : assetId;

            for (let copy = 0; copy < copyCount; copy++) {
                labelsToPrint.push({
                    imageDataUri,
                    displayLabel
                });
            }
        }

        return labelsToPrint;
    };

    /**
     * Memuat file gambar QR dari File Cabinet menjadi Data URI Base64 (dengan cache)
     * @param {string} fileId
     * @param {Map} cache
     * @returns {string}
     */
    const getImageDataUri = (fileId, cache) => {
        if (cache.has(fileId)) {
            return cache.get(fileId);
        }

        try {
            const fileObj = file.load({ id: fileId });
            const base64Data = fileObj.getContents();
            const mimeType = fileObj.fileType === file.Type.JPGIMAGE ? 'image/jpeg' : 'image/png';
            const dataUri = `data:${mimeType};base64,${base64Data}`;

            cache.set(fileId, dataUri);
            return dataUri;
        } catch (error) {
            log.error({
                title: `Gagal memuat file QR ID: ${fileId}`,
                details: error
            });
            cache.set(fileId, '');
            return '';
        }
    };

  /**
     * Merender BFO XML menjadi file PDF ukuran A4 dengan grid 4 kolom (1/4 lebar kertas)
     * @param {Array<Object>} labels
     * @returns {file.File}
     */
    const generateQrPdf = (labels) => {
        const COLUMNS_PER_ROW = 4; // A4 width = 210mm -> 1/4 width = 52.5mm per kolom
        let rowsHtml = '';

        for (let i = 0; i < labels.length; i += COLUMNS_PER_ROW) {
            rowsHtml += '<tr>';

            for (let col = 0; col < COLUMNS_PER_ROW; col++) {
                const item = labels[i + col];
                if (item) {
                    const escapedText = xml.escape({ xmlText: item.displayLabel });
                    rowsHtml += `
                        <td class="label-cell">
                            <table class="inner-table">
                                <tr>
                                    <td class="qr-cell">
                                        <img class="qr-img" src="${item.imageDataUri}" />
                                    </td>
                                </tr>
                                <tr>
                                    <td class="text-cell">
                                        <p class="label-text">${escapedText}</p>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    `;
                } else {
                    rowsHtml += '<td class="label-cell empty-cell"></td>';
                }
            }

            rowsHtml += '</tr>';
        }

        const xmlTemplate = `<?xml version="1.0"?>
<!DOCTYPE pdf PUBLIC "-//big.faceless.org//report" "report-1.1.dtd">
<pdf>
    <head>
        <style type="text/css">
            body {
                font-family: Helvetica, Arial, sans-serif;
                margin: 0;
                padding: 0;
            }
            table.grid {
                width: 210mm;
                border-collapse: collapse;
                table-layout: fixed;
            }
            td.label-cell {
                width: 52.5mm;
                padding: 4mm 2.5mm;
                vertical-align: top;
                border: 0.2pt dashed #cccccc;
            }
            td.empty-cell {
                border: none;
            }
            table.inner-table {
                width: 100%;
                border-collapse: collapse;
            }
            td.qr-cell {
                text-align: center;
                padding: 0 0 2.5mm 0;
            }
            img.qr-img {
                width: 42mm;
                height: 42mm;
            }
            td.text-cell {
                text-align: center;
                padding: 0;
            }
            p.label-text {
                font-size: 8pt;
                line-height: 11pt;
                font-weight: bold;
                color: #111111;
                margin: 0;
                padding: 0;
                text-align: center;
            }
        </style>
    </head>
    <body size="A4" padding="0mm">
        <table class="grid">
            ${rowsHtml}
        </table>
    </body>
</pdf>`;

        const pdfFile = render.xmlToPdf({
            xmlString: xmlTemplate
        });
        pdfFile.name = `Asset_QR_Labels_${Date.now()}.pdf`;

        return pdfFile;
    };

    return { onRequest };
});