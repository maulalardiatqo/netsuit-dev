/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 */
define(['N/record', 'N/file', 'N/https', 'N/url', 'N/log'], (record, file, https, url, log) => {

    const afterSubmit = (context) => {
        try {
            // Hanya jalankan pada event CREATE dan EDIT (mengabaikan XEDIT agar tidak infinite loop)
            if (context.type !== context.UserEventType.CREATE && context.type !== context.UserEventType.EDIT) {
                return;
            }

            const newRec = context.newRecord;
            const recId = newRec.id;
            const recType = newRec.type;
            const assetDesc = newRec.getValue({ fieldId: 'custrecord_assetdescr' }) || '';
            const physicalLocation = newRec.getValue({ fieldId: 'custrecord_assetphysicallocn' }) || '';
            const recName = newRec.getValue({ fieldId: 'name' }) || String(recId);
            const subsidiaryId = newRec.getValue({ fieldId: 'custrecord_assetsubsidiary' });

            // 1. Ambil URL Logo dari Subsidiary
            let logoUrl = '';
            if (subsidiaryId) {
                const subRec = record.load({
                    type: record.Type.SUBSIDIARY,
                    id: subsidiaryId
                });
                const logoFileId = subRec.getValue({ fieldId: 'logo' });

                if (logoFileId) {
                    const logoFile = file.load({ id: logoFileId });
                    const domain = url.resolveDomain({ hostType: url.HostType.APPLICATION });
                    logoUrl = `https://${domain}${logoFile.url}`;
                }
            }

            // 2. Gabungkan data dan bangun URL API QR Code
            // size=300 mengunci dimensi 300x300 px; margin=1 menjaga ukuran visual kotak QR tetap seragam
            const qrText = `${recName},${assetDesc},${physicalLocation}`;
            let qrApiUrl = `https://quickchart.io/qr?text=${encodeURIComponent(qrText)}&format=png&size=300&margin=1&ecLevel=H`;
            if (logoUrl) {
                qrApiUrl += `&centerImageUrl=${encodeURIComponent(logoUrl)}&centerImageSizeRatio=0.25`;
            }

            // 3. Request gambar QR via N/https
            const response = https.get({ url: qrApiUrl });
            log.debug('response', response);
            if (response.code !== 200) {
                log.error('QR Generation Failed', `HTTP ${response.code}: ${response.body}`);
                return;
            }

            // 4. Sanitasi nama file agar tidak error jika 'name' mengandung karakter ilegal (/, \, :, dll)
            const safeName = recName.replace(/[^a-zA-Z0-9_-]/g, '_');
            const fileName = `qr-${safeName}.png`;

            // 5. Simpan gambar ke File Cabinet (folder -4 = Images)
            const qrFile = file.create({
                name: fileName,
                fileType: file.Type.PNGIMAGE,
                contents: response.body,
                folder: -4,
                isOnline: true
            });

            const savedFileId = qrFile.save();

            // 6. Set File ID ke field custrecord_abj_qr_image pada record
            record.submitFields({
                type: recType,
                id: recId,
                values: {
                    custrecord_abj_qr_image: savedFileId
                },
                options: {
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                }
            });

            log.audit('QR Generated', `Record ID: ${recId} | File ID: ${savedFileId} | File Name: ${fileName}`);

        } catch (e) {
            log.error('Error in afterSubmit QR Generator', e);
        }
    };

    return { afterSubmit };
});