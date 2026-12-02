/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 */
define(['N/search', 'N/log', 'N/record', 'N/query'], (search, log, record, query) => {

    const afterSubmit = (scriptContext) => {
        try {
            const { newRecord, type, UserEventType } = scriptContext;
            if (
                type !== UserEventType.CREATE &&
                type !== UserEventType.EDIT &&
                type !== UserEventType.COPY
            ) {
                return;
            }

            const idRec = newRecord.id;
            const cekEmpType = newRecord.getValue({ fieldId: 'custentity_stc_employee_type' });

            if (cekEmpType == 1) {
                createAllocation(idRec);
            }
        } catch (e) {
            log.error('error in afterSubmit', e);
        }
    };

    function normalizeIds(rawVal) {
        if (!rawVal) return [];
        const rawArray = Array.isArray(rawVal) ? rawVal : String(rawVal).split('\u0005');
        const uniqueSet = new Set();

        rawArray.forEach((item) => {
            if (item !== null && item !== undefined) {
                const cleaned = String(item).trim();
                if (cleaned !== '') {
                    uniqueSet.add(cleaned);
                }
            }
        });

        return Array.from(uniqueSet);
    }

    function areSameIdSets(listA, listB) {
        if (listA.length !== listB.length) return false;
        const setB = new Set(listB.map(String));
        return listA.every((id) => setB.has(String(id)));
    }

    function isScheduleInactive(allocRec) {
        const inactiveVal = allocRec.getValue({ fieldId: 'inactive' });
        const isInactiveVal = allocRec.getValue({ fieldId: 'isinactive' });
        return (
            inactiveVal === true ||
            inactiveVal === 'T' ||
            isInactiveVal === true ||
            isInactiveVal === 'T'
        );
    }

    /**
     * Menghasilkan tanggal akhir bulan berjalan untuk field 'nextdate' saat frequency = MONTHLY.
     * Jika ingin tanggal statis seperti di Map/Reduce (31 Okt 2026), ganti isi fungsi menjadi:
     * return new Date(2026, 9, 31);
     */
    function getNextAllocationDate() {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth() + 1, 0);
    }

    /**
     * Mengecek berdasarkan nama jadwal pada tabel SuiteQL 'allocationschedule'
     * (sesuai skema tabel yang terbukti berjalan di Map/Reduce Script).
     */
    function checkScheduleByNameInDb(scheduleName) {
        const sql = `
            SELECT id, name, inactive
            FROM allocationschedule
            WHERE name = ?
        `;
        const rows = query.runSuiteQL({
            query: sql,
            params: [scheduleName]
        }).asMappedResults();

        if (!rows || rows.length === 0) {
            return { exists: false, activeId: null, hasInactive: false };
        }

        let activeId = null;
        let hasInactive = false;

        rows.forEach((row) => {
            const isInactive = row.inactive === 'T' || row.inactive === true;

            if (isInactive) {
                hasInactive = true;
            } else if (!activeId) {
                activeId = String(row.id);
            }
        });

        return {
            exists: true,
            activeId: activeId,
            hasInactive: hasInactive
        };
    }

    function createAllocation(idRec) {
        const recLoad = record.load({
            type: 'employee',
            id: idRec
        });

        const currentLinks = normalizeIds(
            recLoad.getValue({ fieldId: 'custentity_stc_link_to_allocation_schdl' })
        );

        const fName = recLoad.getValue({ fieldId: 'firstname' }) || '';
        const lName = recLoad.getValue({ fieldId: 'lastname' }) || '';
        const fullName = (fName + ' ' + lName).trim();
        const costCenter = recLoad.getValue({ fieldId: 'department' });

        // 1. Ambil Mapping aktif dari Custom Record
        const masterMappings = [];
        const mappingSearch = search.create({
            type: 'customrecord_mapping_account_allocation',
            filters: [
                ['isinactive', 'is', 'F']
            ],
            columns: [
                search.createColumn({ name: 'custrecord_account_source' }),
                search.createColumn({ name: 'custrecord_account_destination' })
            ]
        });

        mappingSearch.run().each((result) => {
            const sourceAcc = result.getValue({ name: 'custrecord_account_source' });
            const destAcc = result.getValue({ name: 'custrecord_account_destination' });

            if (sourceAcc && destAcc) {
                masterMappings.push({
                    source: String(sourceAcc),
                    destination: String(destAcc)
                });
            }
            return true;
        });

        if (masterMappings.length === 0) {
            log.debug('Status', 'Tidak ada data di mapping account allocation.');
            return;
        }

        // 2. Cek jadwal yang saat ini tertaut di field Employee
        const validActiveIds = [];
        const usedDestAccounts = new Set();

        currentLinks.forEach((allocId) => {
            try {
                const allocRec = record.load({
                    type: 'allocationschedule',
                    id: allocId
                });

                const destCount = allocRec.getLineCount({ sublistId: 'allocationdestination' });
                const schedAccounts = [];
                for (let i = 0; i < destCount; i++) {
                    const accId = allocRec.getSublistValue({
                        sublistId: 'allocationdestination',
                        fieldId: 'account',
                        line: i
                    });
                    if (accId) {
                        schedAccounts.push(String(accId));
                    }
                }

                // Jika jadwal Inactive: skip dari field Employee & tandai akun tidak perlu dibuat ulang
                if (isScheduleInactive(allocRec)) {
                    schedAccounts.forEach((acc) => usedDestAccounts.add(acc));
                    log.audit('Skip Inactive Schedule on Employee', {
                        allocationId: allocId,
                        name: allocRec.getValue({ fieldId: 'name' })
                    });
                    return;
                }

                validActiveIds.push(String(allocId));
                schedAccounts.forEach((acc) => usedDestAccounts.add(acc));
            } catch (e) {
                log.error('Error loading existing allocation schedule ' + allocId, e);
            }
        });

        // 3. Filter pasangan akun yang belum ter-cover dari field Employee
        const missingMappings = masterMappings.filter((mapping) => {
            return !usedDestAccounts.has(String(mapping.destination));
        });

        const newAllocationIds = [];

        if (missingMappings.length > 0) {
            const missingDestIds = Array.from(
                new Set(missingMappings.map((m) => String(m.destination)))
            );
            const accountNames = {};

            const accountSearch = search.create({
                type: search.Type.ACCOUNT,
                filters: [
                    ['internalid', 'anyof', missingDestIds]
                ],
                columns: ['internalid', 'number']
            });

            accountSearch.run().each((result) => {
                const id = String(result.getValue({ name: 'internalid' }));
                const acctname = result.getValue({ name: 'number' }) || '';
                accountNames[id] = acctname;
                return true;
            });

            const nextDateVal = getNextAllocationDate();

            missingMappings.forEach((mapping) => {
                const accDesId = String(mapping.destination);
                const accountSouc = mapping.source;

                const acctnameFull = accountNames[accDesId] || '';
                const accountName = acctnameFull.split(':').pop().trim();
                const recName = accountName + ' - ' + fullName;

                // Cek di tabel SuiteQL 'allocationschedule' agar tidak duplikat atau membuat ulang yang inactive
                try {
                    const byName = checkScheduleByNameInDb(recName);
                    if (byName.exists) {
                        if (byName.activeId) {
                            log.audit('Reuse Existing Active Schedule by Name', {
                                id: byName.activeId,
                                name: recName
                            });
                            newAllocationIds.push(byName.activeId);
                            return;
                        }
                        if (byName.hasInactive) {
                            log.audit('Skip Create - Inactive Schedule Name Exists', recName);
                            return;
                        }
                    }
                } catch (queryErr) {
                    log.error('SuiteQL Check Failed on allocationschedule', queryErr);
                }

                // 4. Buat Allocation Schedule baru
                try {
                    log.debug('Creating missing allocation', 'Name: ' + recName);

                    const recCreate = record.create({
                        type: 'allocationschedule',
                        isDynamic: true
                    });

                    // Set mode alokasi lebih dulu sebelum jadwal frekuensi & tanggal
                    recCreate.setValue({ fieldId: 'name', value: recName });
                    recCreate.setValue({ fieldId: 'allocationmode', value: 'DYNAMIC' });
                    recCreate.setValue({ fieldId: 'weightsource', value: 723 });
                    recCreate.setValue({ fieldId: 'datebasis', value: 'PTD' });
                    recCreate.setValue({ fieldId: 'unit', value: 1 });
                    recCreate.setValue({ fieldId: 'frequency', value: 'MONTHLY' });
                    recCreate.setValue({ fieldId: 'nextdate', value: nextDateVal });
                    recCreate.setValue({ fieldId: 'remindforever', value: true }); // Boolean true, bukan 'T'

                    // --- Source Tab ---
                    recCreate.selectNewLine({ sublistId: 'allocationsource' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'account', value: accountSouc });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'entity', value: idRec });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'class', value: '114' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'department', value: 3 });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'cseg1', value: '2' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'cseg_stc_sof', value: '66' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationsource', fieldId: 'location', value: '-1' });
                    recCreate.commitLine({ sublistId: 'allocationsource' });

                    // --- Destination Tab ---
                    recCreate.selectNewLine({ sublistId: 'allocationdestination' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'account', value: accDesId });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'department', value: costCenter });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'entity', value: idRec });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'class', value: '0' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'cseg_stc_sof', value: '0' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'cseg1', value: '2' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'cseg_stc_drc_segmen', value: '0' });
                    recCreate.setCurrentSublistValue({ sublistId: 'allocationdestination', fieldId: 'cseg_stc_segmentdea', value: '0' });
                    recCreate.commitLine({ sublistId: 'allocationdestination' });

                    const recId = recCreate.save({
                        enableSourcing: true,
                        ignoreMandatoryFields: true
                    });

                    if (recId) {
                        // Kunci frequency & nextdate dengan cara yang sama persis seperti Map/Reduce (bypass UI sourcing)
                        record.submitFields({
                            type: 'allocationschedule',
                            id: recId,
                            values: {
                                frequency: 'MONTHLY',
                                nextdate: nextDateVal
                            },
                            options: {
                                enableSourcing: false,
                                ignoreMandatoryFields: true
                            }
                        });

                        newAllocationIds.push(String(recId));
                    }
                } catch (createErr) {
                    log.error('Failed creating allocation schedule: ' + recName, createErr);
                }
            });
        }

        // 5. Simpan daftar ID yang aktif saja ke Employee
        const combinedIds = Array.from(new Set([...validActiveIds, ...newAllocationIds]));

        if (!areSameIdSets(currentLinks, combinedIds)) {
            log.debug('Updating Employee with Active IDs Only', combinedIds);

            recLoad.setValue({
                fieldId: 'custentity_stc_link_to_allocation_schdl',
                value: combinedIds
            });
            recLoad.save({
                enableSourcing: false,
                ignoreMandatoryFields: true
            });
        }
    }

    return {
        afterSubmit: afterSubmit
    };
});