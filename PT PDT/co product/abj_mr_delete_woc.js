/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @Description Menghapus transaksi WO, WOIssue, WOCompl secara berurutan agar tidak error dependensi
 */
define(['N/search', 'N/record', 'N/log'], (search, record, log) => {

    /**
     * Memuat saved search dan menambahkan kolom 'createdfrom' untuk grouping.
     */
    const getInputData = () => {
        try {
            // Load saved search yang sudah dibuat di NetSuite UI
            const transactionSearch = search.load({
                id: 'customsearch738'
            });

            // Menambahkan kolom createdfrom secara dinamis. 
            // Ini krusial agar kita tahu WOIssue/WOCompl ini milik Work Order yang mana.
            transactionSearch.columns.push(search.createColumn({ name: 'createdfrom' }));

            return transactionSearch;
        } catch (e) {
            log.error({ title: 'Error in getInputData', details: e });
            throw e;
        }
    };

    /**
     * Mengelompokkan semua hasil pencarian berdasarkan ID dari Induk Work Order-nya.
     */
    const map = (context) => {
        try {
            const searchResult = JSON.parse(context.value);
            const values = searchResult.values;

            // Mengambil ID dan Tipe transaksi dengan aman
            const internalId = values.internalid.value || values.internalid;
            const tranType = values.type.value || values.type;

            // Mengambil Created From (Jika Work Order, field ini mungkin kosong)
            let createdFrom = null;
            if (values.createdfrom) {
                createdFrom = values.createdfrom.value || values.createdfrom;
            }

            // Tentukan Parent ID. 
            // Jika tipe = WorkOrd, dia adalah parentnya sendiri. 
            // Jika tipe lain, parentnya adalah field createdFrom.
            const parentId = (tranType === 'WorkOrd') ? internalId : (createdFrom || internalId);

            // Grouping ke Reduce menggunakan parentId
            context.write({
                key: parentId,
                value: {
                    internalId: internalId,
                    tranType: tranType
                }
            });
        } catch (e) {
            log.error({ title: 'Error in map', details: e });
        }
    };

    /**
     * Mengeksekusi penghapusan berurutan di dalam 1 keluarga (Parent/Child) Work Order
     */
    const reduce = (context) => {
        try {
            const parentId = context.key;
            // Parse semua transaksi yang masuk dalam keluarga Work Order ini
            const transactions = context.values.map(val => JSON.parse(val));

            // Peta Prioritas: Semakin kecil angkanya, semakin awal dihapus
            const priorityMap = {
                'WOCompl': 1,
                'WOIssue': 2,
                'WorkOrd': 3
            };

            // Peta tipe record NetSuite
            const recordTypeMap = {
                'WOCompl': record.Type.WORK_ORDER_COMPLETION,
                'WOIssue': record.Type.WORK_ORDER_ISSUE,
                'WorkOrd': record.Type.WORK_ORDER
            };

            // Sorting transaksi berdasarkan prioritas
            transactions.sort((a, b) => {
                const priorityA = priorityMap[a.tranType] || 99;
                const priorityB = priorityMap[b.tranType] || 99;
                
                // Jika prioritas sama (misal ada 2 WOCompl), urutkan dari ID terbesar (terbaru)
                if (priorityA === priorityB) {
                    return b.internalId - a.internalId; 
                }
                return priorityA - priorityB;
            });

            log.debug(`Memproses Parent ID: ${parentId}`, `Jumlah record terkait yang akan dihapus: ${transactions.length}`);

            // Hapus secara sinkronus dan berurutan agar aman dari error
            for (const txn of transactions) {
                const recType = recordTypeMap[txn.tranType];

                if (!recType) {
                    log.error('Tipe Transaksi Tidak Dikenal', txn.tranType);
                    continue;
                }

                try {
                    record.delete({
                        type: recType,
                        id: txn.internalId
                    });
                    log.debug('Berhasil Dihapus', `Tipe: ${txn.tranType} | ID: ${txn.internalId}`);
                } catch (delErr) {
                    log.error('Gagal Menghapus', `Tipe: ${txn.tranType} | ID: ${txn.internalId} | Pesan: ${delErr.message}`);
                }
            }
        } catch (e) {
            log.error({ title: 'Error in reduce', details: e });
        }
    };

    /**
     * Laporan eksekusi akhir
     */
    const summarize = (summary) => {
        let totalErrors = 0;

        summary.mapSummary.errors.iterator().each((key, error) => {
            log.error(`Map Error for key: ${key}`, error);
            totalErrors++;
            return true;
        });

        summary.reduceSummary.errors.iterator().each((key, error) => {
            log.error(`Reduce Error for key: ${key}`, error);
            totalErrors++;
            return true;
        });

        log.audit({
            title: 'Proses Penghapusan Selesai',
            details: `Total Map/Reduce Errors: ${totalErrors}`
        });
    };

    return { getInputData, map, reduce, summarize };
});