/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @NModuleScope SameAccount
 */
define(['N/record', 'N/query', 'N/log'], (record, query, log) => {

    /**
     * Mengambil data menggunakan SuiteQL Query dengan filter spesifik
     */
    const getInputData = (context) => {
        const sql = `
            SELECT id, name, frequency, nextdate 
            FROM allocationschedule 
            WHERE inactive = 'F'
        `;
        
        log.debug({
            title: 'Eksekusi SuiteQL',
            details: sql
        });

        // Mengeksekusi query dan mengembalikan hasil sebagai array JSON
        return query.runSuiteQL({
            query: sql
        }).asMappedResults();
    };

    /**
     * Memproses setiap baris data secara paralel
     */
    const map = (context) => {
        const result = JSON.parse(context.value);
        log.debug('result', result)
        const internalId = result.id;
        log.debug('internalId', internalId)

        try {
            const nextDateVal = new Date(2026, 9, 31);

            record.submitFields({
                type: 'allocationschedule',
                id: internalId,
                values: {
                    'frequency': 'MONTHLY',
                    'nextdate': nextDateVal
                },
                options: {
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                }
            });

            // Kirim flag SUCCESS ke summarize untuk dihitung
            context.write({
                key: internalId,
                value: 'SUCCESS'
            });
            
            log.debug({
                title: 'Update Berhasil',
                details: `ID: ${internalId} berhasil diupdate ke MONTHLY dan 31/10/2026`
            });

        } catch (e) {
            // Log error untuk internal ID spesifik, skip ke record berikutnya
            log.error({
                title: `Gagal Update Allocation Schedule ID: ${internalId}`,
                details: e.message
            });
        }
    };

    /**
     * Menghitung total sukses dan mencetak laporan eksekusi
     */
    const summarize = (summary) => {
        let successCount = 0;
        let errorCount = 0;

        // Hitung total record yang berhasil di-update
        summary.output.iterator().each((key, value) => {
            if (value === 'SUCCESS') {
                successCount++;
            }
            return true;
        });

        // Hitung dan log jika ada unhandled exception di tahap Map
        summary.mapSummary.errors.iterator().each((key, error, executionNo) => {
            errorCount++;
            log.error({
                title: `Unhandled Map Error pada ID: ${key}`,
                details: error
            });
            return true;
        });

        // Rekapitulasi akhir
        log.audit({
            title: 'Proses Map/Reduce SuiteQL Selesai',
            details: `Total Record Berhasil Diupdate: ${successCount} | Total Data Gagal/Error: ${errorCount}`
        });
    };

    return { getInputData, map, summarize };
});