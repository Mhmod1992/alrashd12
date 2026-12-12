import React, { useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { uuidv4, getPlateSearchVariations } from '../../lib/utils';
import {
    InspectionRequest, PendingRequest, Client, Car, CarMake, CarModel, InspectionType,
    Broker, CustomFindingCategory, PredefinedFinding, Expense, Revenue,
    InternalMessage, Technician, Reservation, ActivityLog, Employee,
    AppNotification, Notification, PaymentType, Page, WhatsAppMessage,
    RequestStatus
} from '../../types';

export const useActionsScope = (
    requests: InspectionRequest[],
    setRequests: React.Dispatch<React.SetStateAction<InspectionRequest[]>>,
    pendingRequests: PendingRequest[],
    setPendingRequests: React.Dispatch<React.SetStateAction<PendingRequest[]>>,
    setSearchedRequests: React.Dispatch<React.SetStateAction<InspectionRequest[] | null>>,
    setClients: React.Dispatch<React.SetStateAction<Client[]>>,
    setCars: React.Dispatch<React.SetStateAction<Car[]>>,
    setCarMakes: React.Dispatch<React.SetStateAction<CarMake[]>>,
    setCarModels: React.Dispatch<React.SetStateAction<CarModel[]>>,
    setBrokers: React.Dispatch<React.SetStateAction<Broker[]>>,
    employees: Employee[],
    setEmployees: React.Dispatch<React.SetStateAction<Employee[]>>,
    setTechnicians: React.Dispatch<React.SetStateAction<Technician[]>>,
    setExpenses: React.Dispatch<React.SetStateAction<Expense[]>>,
    setInspectionTypes: React.Dispatch<React.SetStateAction<InspectionType[]>>,
    setCustomFindingCategories: React.Dispatch<React.SetStateAction<CustomFindingCategory[]>>,
    setPredefinedFindings: React.Dispatch<React.SetStateAction<PredefinedFinding[]>>,
    setReservations: React.Dispatch<React.SetStateAction<Reservation[]>>,
    setUnreadMessagesCount: React.Dispatch<React.SetStateAction<number>>,
    setWhatsappMessages: React.Dispatch<React.SetStateAction<WhatsAppMessage[]>>,
    setUnreadWhatsAppCount: React.Dispatch<React.SetStateAction<number>>,
    setSystemLogs: React.Dispatch<React.SetStateAction<ActivityLog[]>>,
    authUser: Employee | null,
    setAuthUser: React.Dispatch<React.SetStateAction<Employee | null>>,
    addNotification: (notification: Omit<Notification, 'id'>) => void,
    createActivityLog: (action: string, details: string, imageUrl?: string, link_id?: string, link_page?: Page) => ActivityLog | null,
    fetchRequests: () => Promise<void>,
    channelRef?: React.MutableRefObject<any>,
    setLastUpdatedRequest?: (req: InspectionRequest | null) => void,
    setLastUpdatedClient?: (client: Client | null) => void,
    setLastUpdatedCar?: (car: Car | null) => void
) => {

    const broadcastEvent = useCallback((event: string, payload: any) => {
        try {
            if (channelRef?.current) {
                channelRef.current.send({
                    type: 'broadcast',
                    event,
                    payload
                });
            } else {
                supabase.channel('public:inspection_requests').send({
                    type: 'broadcast',
                    event,
                    payload
                });
            }
        } catch (e) {
            console.warn(`Broadcast ${event} failed:`, e);
        }
    }, [channelRef]);

    const sendSystemNotification = useCallback(async (notification: {
        title: string;
        message: string;
        type: 'login' | 'general' | 'new_request' | 'status_change' | 'delete_request' | 'update_request';
        link?: Page;
        link_id?: string;
        user_id?: string | null;
        created_by_name?: string;
    }) => {
        try {
            const { error } = await supabase.from('notifications').insert({
                ...notification,
                created_by_name: notification.created_by_name || authUser?.name || 'النظام',
                is_read: false
            });
            if (error) throw error;
        } catch (e) {
            console.error("Failed to send system notification:", e);
        }
    }, [authUser]);

    const syncToTvDisplay = useCallback(async (request: InspectionRequest) => {
        try {
            const tvData: any = {
                request_id: request.id,
                request_number: request.request_number,
                car_name_ar: `${request.car_snapshot?.make_ar || ''} ${request.car_snapshot?.model_ar || ''}`.trim(),
                car_name_en: `${request.car_snapshot?.make_en || ''} ${request.car_snapshot?.model_en || ''}`.trim(),
                plate_ar: request.car_snapshot ? (request as any).plate_number : '', // Falling back if needed
                plate_en: request.car_snapshot ? (request as any).plate_number_en : '',
                status: request.status,
                ready_at: request.status === RequestStatus.COMPLETE ? new Date().toISOString() : null,
            };

            // If we have access to the car data directly from state or need to fetch it
            const { data: carData } = await supabase.from('cars').select('plate_number, plate_number_en, make_id').eq('id', request.car_id).single();
            if (carData) {
                tvData.plate_ar = carData.plate_number;
                tvData.plate_en = carData.plate_number_en;
                
                // Try to get the logo URL from car_makes
                const { data: makeData } = await supabase.from('car_makes').select('logo_url').eq('id', carData.make_id).single();
                if (makeData) {
                    tvData.car_logo = makeData.logo_url;
                }
            }

            const { error } = await supabase.from('customer_display_queue').upsert(tvData, { onConflict: 'request_id' });
            if (error) throw error;
        } catch (e) {
            console.error("Failed to sync to TV display:", e);
        }
    }, []);

    // --- REQUESTS ---
    const updateRequest = useCallback(async (updatedRequest: Partial<InspectionRequest> & { id: string }): Promise<void> => {
        const { client_snapshot, ...rawUpdate } = updatedRequest as any;
        const fullRequest = requests.find(r => r.id === updatedRequest.id);
        const effectiveSnapshot = client_snapshot || rawUpdate.inspection_data?.client_snapshot;

        if (effectiveSnapshot) {
            let baseInspectionData = rawUpdate.inspection_data || fullRequest?.inspection_data;
            if (!baseInspectionData) {
                try {
                    const { data: existingRow } = await supabase
                        .from('inspection_requests')
                        .select('inspection_data')
                        .eq('id', updatedRequest.id)
                        .maybeSingle();
                    baseInspectionData = existingRow?.inspection_data;
                } catch {}
            }
            rawUpdate.inspection_data = {
                ...(baseInspectionData || {}),
                client_snapshot: effectiveSnapshot
            };
        }

        const localPatch: Partial<InspectionRequest> & { id: string } = {
            ...rawUpdate,
            ...(effectiveSnapshot ? { client_snapshot: effectiveSnapshot } : {})
        };
        const merged = { ...(fullRequest || {}), ...localPatch } as InspectionRequest;

        setRequests(prev => prev.map(r => r.id === updatedRequest.id ? { ...r, ...localPatch } : r));
        setSearchedRequests(prev => {
            if (!prev) return null;
            return prev.map(r => r.id === updatedRequest.id ? { ...r, ...localPatch } : r);
        });

        if (setLastUpdatedRequest) {
            setLastUpdatedRequest(merged);
        }

        const { error } = await supabase.from('inspection_requests').update(rawUpdate).eq('id', updatedRequest.id);
        if (error) throw error;

        // Broadcast lean request change to all other devices in real-time immediately via active channel
        // Only essential metadata fields are sent (~200 bytes) without heavy findings/notes/logs to protect egress bandwidth
        const leanSnapshot = merged.client_snapshot || merged.inspection_data?.client_snapshot;
        const leanRecord: Partial<InspectionRequest> & { id: string } = {
            id: merged.id,
            request_number: merged.request_number,
            inspection_type_id: merged.inspection_type_id,
            status: merged.status,
            price: merged.price,
            payment_type: merged.payment_type,
            payment_note: merged.payment_note,
            split_payment_details: merged.split_payment_details,
            client_id: merged.client_id,
            ...(leanSnapshot ? { client_snapshot: leanSnapshot } : {}),
            car_id: merged.car_id,
            car_snapshot: merged.car_snapshot,
            employee_id: merged.employee_id,
            broker: merged.broker,
            updated_at: merged.updated_at || new Date().toISOString()
        };
        broadcastEvent('official_request_change', { action: 'UPDATE', record: leanRecord });

        // Sync to TV after update ONLY if status is being changed
        if ('status' in updatedRequest) {
            if (updatedRequest.status === RequestStatus.COMPLETE) {
                try {
                    localStorage.removeItem(`request_draft_${updatedRequest.id}`);
                } catch (e) {
                    console.warn('Failed to remove draft on completion', e);
                }
            }
            if (fullRequest) {
                syncToTvDisplay(merged);
            }
        }
    }, [setRequests, setSearchedRequests, requests, setLastUpdatedRequest, broadcastEvent, syncToTvDisplay]);

    const updateRequestAndAssociatedData = useCallback(async (payload: { originalRequest: InspectionRequest; formData: { client_id: string; car: Partial<Omit<Car, 'id'>>; request: any; } }) => {
        const { originalRequest, formData } = payload;
        const { client_id, car: carData, request: requestData } = formData;
        
        let targetCarId = originalRequest.car_id;

        if (carData && Object.keys(carData).length > 0) {
            const newPlate = carData.plate_number ? carData.plate_number.trim() : null;
            const newPlateEn = carData.plate_number_en ? carData.plate_number_en.trim() : null;
            const newVin = carData.vin ? carData.vin.trim() : null;

            let matchedCar: Car | null = null;

            // 1. البحث عن سيارة مطابقة برقم الهيكل (VIN) إذا وجد
            if (newVin) {
                const cleanVin = newVin.replace(/\s+/g, '');
                const { data: vinMatches } = await supabase
                    .from('cars')
                    .select('*')
                    .ilike('vin', `%${cleanVin}%`)
                    .limit(1);

                if (vinMatches && vinMatches.length > 0) {
                    matchedCar = vinMatches[0] as Car;
                }
            }

            // 2. البحث عن سيارة مطابقة برقم اللوحة (عربي أو إنجليزي)
            if (!matchedCar && (newPlate || newPlateEn)) {
                // تطابق تام أولاً
                if (newPlate) {
                    const { data: exactPlateAr } = await supabase
                        .from('cars')
                        .select('*')
                        .eq('plate_number', newPlate)
                        .limit(1);
                    if (exactPlateAr && exactPlateAr.length > 0) {
                        matchedCar = exactPlateAr[0] as Car;
                    }
                }

                if (!matchedCar && newPlateEn) {
                    const { data: exactPlateEn } = await supabase
                        .from('cars')
                        .select('*')
                        .eq('plate_number_en', newPlateEn)
                        .limit(1);
                    if (exactPlateEn && exactPlateEn.length > 0) {
                        matchedCar = exactPlateEn[0] as Car;
                    }
                }

                // بحث بالصيغ الدقيقة للوحة (المسافات واللغات) إذا لم نجد تطابق تام مباشر
                if (!matchedCar) {
                    const plateQuery = newPlate || newPlateEn || '';
                    const variations = getPlateSearchVariations(plateQuery);
                    if (variations.length > 0) {
                        const orConditions = variations.flatMap(v => {
                            const safeVal = v.replace(/"/g, '');
                            return [`plate_number.eq."${safeVal}"`, `plate_number_en.eq."${safeVal}"`];
                        });
                        const { data: matchedRecords } = await supabase
                            .from('cars')
                            .select('*')
                            .or(orConditions.join(','))
                            .limit(1);
                        if (matchedRecords && matchedRecords.length > 0) {
                            matchedCar = matchedRecords[0] as Car;
                        }
                    }
                }
            }

            if (matchedCar) {
                // تم العثور على سيارة مسجلة مسبقاً
                targetCarId = matchedCar.id;

                if (matchedCar.id === originalRequest.car_id) {
                    // هي نفس السيارة الحالية للطلب - تحديث بياناتها (الموديل، السنة، إلخ)
                    const { error: carError } = await supabase.from('cars').update(carData).eq('id', matchedCar.id);
                    if (carError) throw carError;
                    const updatedCar = { ...matchedCar, ...carData } as Car;
                    setCars(prev => prev.map(c => c.id === updatedCar.id ? updatedCar : c));
                    if (setLastUpdatedCar) setLastUpdatedCar(updatedCar);
                    broadcastEvent('car_change', { action: 'UPDATE', record: updatedCar });
                } else {
                    // تم ربط الطلب بسيارة أخرى موجودة مسبقاً في قاعدة البيانات
                    // لا نلمس السيارة القديمة originalRequest.car_id، ونربط الطلب بالسيارة المطابقة
                    const { error: carError } = await supabase.from('cars').update(carData).eq('id', matchedCar.id);
                    if (!carError) {
                        const updatedCar = { ...matchedCar, ...carData } as Car;
                        setCars(prev => {
                            const exists = prev.some(c => c.id === updatedCar.id);
                            return exists ? prev.map(c => c.id === updatedCar.id ? updatedCar : c) : [updatedCar, ...prev];
                        });
                        if (setLastUpdatedCar) setLastUpdatedCar(updatedCar);
                        broadcastEvent('car_change', { action: 'UPDATE', record: updatedCar });
                    }
                }
            } else {
                // لم يتم العثور على أي سيارة مطابقة في قاعدة البيانات
                // التحقق: هل السيارة الأصلية مسجلة ومرتبطة بفحوصات أخرى في النظام؟
                let isOriginalCarShared = false;
                if (originalRequest.car_id) {
                    const { count, error: countErr } = await supabase
                        .from('inspection_requests')
                        .select('id', { count: 'exact', head: true })
                        .eq('car_id', originalRequest.car_id)
                        .neq('id', originalRequest.id);
                    if (!countErr && (count || 0) > 0) {
                        isOriginalCarShared = true;
                    }
                }

                if (isOriginalCarShared || !originalRequest.car_id) {
                    // السيارة القديمة فحصت لدينا سابقاً أو لها طلبات أخرى -> لا نعدلها حفاظاً على سجلها وتاريخها
                    // بل ننشئ سيارة جديدة تماماً في جدول cars ونربط هذا الطلب بها
                    const newCarPayload: Partial<Car> = {
                        make_id: carData.make_id,
                        model_id: carData.model_id,
                        year: carData.year,
                        plate_number: carData.plate_number || null,
                        plate_number_en: carData.plate_number_en || null,
                        vin: carData.vin || null
                    };

                    const { data: createdCar, error: insertErr } = await supabase
                        .from('cars')
                        .insert(newCarPayload)
                        .select()
                        .single();

                    if (insertErr) throw insertErr;
                    if (createdCar) {
                        targetCarId = createdCar.id;
                        setCars(prev => [createdCar as Car, ...prev]);
                        if (setLastUpdatedCar) setLastUpdatedCar(createdCar as Car);
                        broadcastEvent('car_change', { action: 'INSERT', record: createdCar });
                    }
                } else {
                    // السيارة غير مرتبطة بأي طلب آخر إطلاقاً (هذا الطلب هو الوحيد لها) -> يمكن تحديث السجل نفسه
                    const { error: carError } = await supabase.from('cars').update(carData).eq('id', originalRequest.car_id);
                    if (carError) throw carError;
                    const { data: updatedCar } = await supabase.from('cars').select('*').eq('id', originalRequest.car_id).single();
                    if (updatedCar) {
                        targetCarId = updatedCar.id;
                        setCars(prev => {
                            const exists = prev.some(c => c.id === updatedCar.id);
                            if (exists) return prev.map(c => c.id === updatedCar.id ? updatedCar : c);
                            return [updatedCar, ...prev];
                        });
                        if (setLastUpdatedCar) setLastUpdatedCar(updatedCar);
                        broadcastEvent('car_change', { action: 'UPDATE', record: updatedCar });
                    }
                }
            }
        }

        const currentRequest = requests.find(r => r.id === originalRequest.id) || originalRequest;
        const newLog = createActivityLog('تعديل بيانات الطلب', `تم تحديث البيانات الأساسية للطلب #${originalRequest.request_number}`);
        const updatedLog = newLog ? [newLog, ...(currentRequest.activity_log || [])] : (currentRequest.activity_log || []);
        
        await updateRequest({
            ...requestData,
            client_id,
            car_id: targetCarId,
            activity_log: updatedLog,
            id: originalRequest.id
        });
    }, [createActivityLog, requests, updateRequest, setCars, setLastUpdatedCar, broadcastEvent]);

    const deleteRequest = useCallback(async (id: string): Promise<void> => {
        const requestToDelete = requests.find(r => r.id === id);
        const reqNum = requestToDelete ? requestToDelete.request_number : '???';
        const { error } = await supabase.from('inspection_requests').delete().eq('id', id);
        if (error) throw error;
        try { localStorage.removeItem(`request_draft_${id}`); } catch (e) {}
        setRequests(prev => prev.filter(r => r.id !== id));
        setSearchedRequests(prev => {
            if (!prev) return null;
            return prev.filter(r => r.id !== id);
        });

        // Broadcast delete to all other connected devices immediately
        broadcastEvent('official_request_change', { action: 'DELETE', id });

        if (authUser) {
            setSystemLogs(prev => [{ id: uuidv4(), timestamp: new Date().toISOString(), employeeId: authUser.id, employeeName: authUser.name, action: 'حذف طلب', details: `تم حذف الطلب رقم #${reqNum}` }, ...prev]);
            sendSystemNotification({ 
                title: 'حذف طلب', 
                message: `قام **${authUser.name}** بحذف الطلب رقم #${reqNum}`, 
                type: 'delete_request',
                created_by_name: authUser.name
            });
        }
    }, [requests, authUser, sendSystemNotification, setRequests, setSearchedRequests, setSystemLogs, broadcastEvent]);

    const deleteRequestsBatch = useCallback(async (ids: string[]): Promise<void> => {
        const { error } = await supabase.from('inspection_requests').delete().in('id', ids);
        if (error) throw error;
        ids.forEach(id => {
            try { localStorage.removeItem(`request_draft_${id}`); } catch (e) {}
            broadcastEvent('official_request_change', { action: 'DELETE', id });
        });
        setRequests(prev => prev.filter(r => !ids.includes(r.id)));
        setSearchedRequests(prev => {
            if (!prev) return null;
            return prev.filter(r => !ids.includes(r.id));
        });
        if (authUser && ids.length > 0) {
            setSystemLogs(prev => [{ id: uuidv4(), timestamp: new Date().toISOString(), employeeId: authUser.id, employeeName: authUser.name, action: 'حذف جماعي', details: `تم حذف ${ids.length} طلبات` }, ...prev]);
        }
    }, [authUser, setRequests, setSearchedRequests, setSystemLogs, broadcastEvent]);

    const addRequest = useCallback(async (request: Omit<InspectionRequest, 'request_number'>): Promise<InspectionRequest> => {
        const { request_number, client_snapshot, ...requestData } = request as any;
        if (client_snapshot) {
            requestData.inspection_data = {
                ...(requestData.inspection_data || {}),
                client_snapshot,
            };
        }
        const { data, error } = await supabase.from('inspection_requests').insert(requestData).select().single();
        if (error) throw error;
        const createdReq = data as InspectionRequest;
        if (client_snapshot && !createdReq.client_snapshot) {
            createdReq.client_snapshot = client_snapshot;
        }
        setRequests(prev => [createdReq, ...prev]);
        
        // Sync to TV after creation
        if (createdReq) syncToTvDisplay(createdReq);
        
        addNotification({ title: 'نجاح', message: 'تم إضافة الطلب بنجاح.', type: 'success' });
        return createdReq;
    }, [sendSystemNotification, setRequests, addNotification, syncToTvDisplay]);

    const addRequestOptimized = useCallback(async (payload: {
        clientName: string;
        clientPhone: string;
        carMakeId: string;
        carModelId: string;
        carYear: number;
        plateNumber: string | null;
        plateNumberEn: string | null;
        vin: string | null;
        carSnapshot: any;
        inspectionTypeId: string;
        paymentType: string;
        paymentNote: string;
        splitPaymentDetails: any;
        price: number;
        status: string;
        employeeId: string;
        broker: any;
        createdAt: string;
        reservationId?: string | null;
        requestNumber?: number;
    }): Promise<InspectionRequest> => {
        const { data, error } = await supabase.rpc('create_inspection_request_v3', {
            p_client_name: payload.clientName,
            p_client_phone: payload.clientPhone,
            p_car_make_id: payload.carMakeId,
            p_car_model_id: payload.carModelId,
            p_car_year: payload.carYear,
            p_plate_number: payload.plateNumber ?? null,
            p_plate_number_en: payload.plateNumberEn ?? null,
            p_vin: payload.vin ?? null,
            p_car_snapshot: payload.carSnapshot,
            p_inspection_type_id: payload.inspectionTypeId,
            p_payment_type: payload.paymentType,
            p_payment_note: payload.paymentNote ?? '',
            p_split_payment_details: payload.splitPaymentDetails ?? null,
            p_price: payload.price,
            p_status: payload.status,
            p_employee_id: payload.employeeId,
            p_broker: payload.broker ?? null,
            p_created_at: payload.createdAt,
            p_reservation_id: payload.reservationId ?? null
        });

        if (error) throw error;
        
        let newRequest = data as InspectionRequest;
        const clientSnapshot = { name: payload.clientName, phone: payload.clientPhone };
        const needsRequestNumberOverride = Boolean(payload.requestNumber && newRequest.request_number !== payload.requestNumber);
        const needsSnapshotInInspectionData = !newRequest.inspection_data?.client_snapshot?.name && Boolean(payload.clientName);

        if (needsRequestNumberOverride || needsSnapshotInInspectionData) {
            const updatePayload: Record<string, any> = {};
            if (needsRequestNumberOverride && payload.requestNumber) {
                updatePayload.request_number = payload.requestNumber;
            }
            if (needsSnapshotInInspectionData) {
                updatePayload.inspection_data = {
                    ...(newRequest.inspection_data || {}),
                    client_snapshot: clientSnapshot,
                };
            }
            const { error: updateError } = await supabase
                .from('inspection_requests')
                .update(updatePayload)
                .eq('id', newRequest.id);

            if (!updateError) {
                if (needsRequestNumberOverride && payload.requestNumber) {
                    newRequest.request_number = payload.requestNumber;
                }
                if (needsSnapshotInInspectionData) {
                    newRequest.inspection_data = updatePayload.inspection_data;
                }
            }
        }

        if (!newRequest.client_snapshot && payload.clientName) {
            newRequest.client_snapshot = clientSnapshot;
        }

        // Keep local clients state in sync with clientName for this request
        if (newRequest.client_id && payload.clientName) {
            let changedFromName: string | null = null;
            setClients(prev => {
                const existingIndex = prev.findIndex(c => c.id === newRequest.client_id);
                if (existingIndex >= 0) {
                    const existing = prev[existingIndex];
                    if (existing.name.trim() !== payload.clientName.trim()) {
                        changedFromName = existing.name.trim();
                        const historyEntry = {
                            old_name: existing.name.trim(),
                            new_name: payload.clientName.trim(),
                            changed_at: new Date().toISOString(),
                            changed_by: authUser?.name || 'إنشاء طلب جديد'
                        };
                        const updated = { 
                            ...existing, 
                            name: payload.clientName.trim(),
                            name_history: [...(existing.name_history || []), historyEntry]
                        };
                        const next = [...prev];
                        next[existingIndex] = updated;
                        return next;
                    }
                    return prev;
                } else {
                    return [{
                        id: newRequest.client_id,
                        name: payload.clientName,
                        phone: payload.clientPhone,
                        created_at: new Date().toISOString()
                    } as Client, ...prev];
                }
            });

            // Persist name_history in DB if client existed locally with a different name and DB trigger didn't already log it
            if (changedFromName) {
                try {
                    const { data: dbClient } = await supabase
                        .from('clients')
                        .select('name_history')
                        .eq('id', newRequest.client_id)
                        .maybeSingle();
                    if (dbClient) {
                        const dbHist = Array.isArray((dbClient as any).name_history) ? (dbClient as any).name_history : [];
                        const last = dbHist[dbHist.length - 1];
                        const alreadyLogged = last && last.old_name === changedFromName && last.new_name === payload.clientName.trim();
                        if (!alreadyLogged) {
                            const nextHist = [
                                ...dbHist,
                                {
                                    old_name: changedFromName,
                                    new_name: payload.clientName.trim(),
                                    changed_at: new Date().toISOString(),
                                    changed_by: authUser?.name || 'إنشاء طلب جديد'
                                }
                            ];
                            await supabase.from('clients').update({ name_history: nextHist } as any).eq('id', newRequest.client_id);
                        }
                    }
                } catch (histErr) {
                    console.warn('Could not sync client name_history on request creation:', histErr);
                }
            }
        }
        
        // Update local state immediately with the returned data
        setRequests(prev => [newRequest, ...prev]);

        // Sync to TV after creation
        syncToTvDisplay(newRequest);

        // Broadcast to all other devices in real-time immediately via active channel
        broadcastEvent('official_request_change', { action: 'INSERT', record: newRequest });
        
        addNotification({ title: 'نجاح', message: 'تم إضافة الطلب بنجاح.', type: 'success' });
        return newRequest;
    }, [authUser, setClients, setRequests, addNotification, syncToTvDisplay, broadcastEvent]);

    // --- PENDING REQUESTS ---
    const addPendingRequest = useCallback(async (payload: Omit<PendingRequest, 'id' | 'pending_number' | 'created_at'>): Promise<PendingRequest> => {
        const { data, error } = await supabase
            .from('pending_requests')
            .insert({
                client_name: payload.client_name,
                client_phone: payload.client_phone,
                car_make_id: payload.car_make_id || null,
                car_model_id: payload.car_model_id || null,
                car_year: payload.car_year || null,
                plate_number: payload.plate_number || null,
                plate_number_en: payload.plate_number_en || null,
                vin: payload.vin || null,
                car_snapshot: payload.car_snapshot || null,
                inspection_type_id: payload.inspection_type_id,
                price: payload.price,
                payment_note: payload.payment_note || null,
                employee_id: payload.employee_id || null,
                broker: payload.broker || null
            })
            .select('*')
            .single();

        if (error) throw error;
        const newPending = data as PendingRequest;
        setPendingRequests(prev => [newPending, ...prev]);

        // Broadcast to all other devices in real-time immediately
        try {
            broadcastEvent('pending_change', { action: 'INSERT', record: newPending });
        } catch (bErr) {
            console.warn("Broadcast pending insert failed:", bErr);
        }

        addNotification({ title: 'نجاح', message: 'تم تسجيل الطلب بانتظار الدفع بنجاح.', type: 'success' });
        return newPending;
    }, [setPendingRequests, addNotification]);

    const deletePendingRequest = useCallback(async (id: string) => {
        const { error } = await supabase.from('pending_requests').delete().eq('id', id);
        if (error) throw error;
        setPendingRequests(prev => prev.filter(p => p.id !== id));

        // Broadcast to all other devices in real-time immediately
        try {
            broadcastEvent('pending_change', { action: 'DELETE', id });
        } catch (bErr) {
            console.warn("Broadcast pending delete failed:", bErr);
        }
    }, [setPendingRequests, broadcastEvent]);

    const updatePendingRequest = useCallback(async (id: string, updates: Partial<PendingRequest>): Promise<PendingRequest> => {
        const { data, error } = await supabase
            .from('pending_requests')
            .update(updates)
            .eq('id', id)
            .select('*')
            .single();

        if (error) throw error;
        const updated = data as PendingRequest;
        setPendingRequests(prev => prev.map(p => p.id === id ? updated : p));

        // Broadcast to all other devices in real-time immediately
        try {
            broadcastEvent('pending_change', { action: 'UPDATE', record: updated });
        } catch (bErr) {
            console.warn("Broadcast pending update failed:", bErr);
        }

        addNotification({ title: 'نجاح', message: 'تم تحديث بيانات الطلب المعلق بنجاح.', type: 'success' });
        return updated;
    }, [setPendingRequests, addNotification, broadcastEvent]);

    const convertPendingToOfficialRequest = useCallback(async (
        pendingReq: PendingRequest,
        paymentMethod: PaymentType,
        splitPaymentDetails?: any,
        overrides?: { client_name?: string; client_phone?: string; price?: number }
    ): Promise<InspectionRequest> => {
        const now = new Date().toISOString();

        const clientName = overrides?.client_name?.trim() || pendingReq.client_name;
        const clientPhone = overrides?.client_phone?.trim() || pendingReq.client_phone;
        const finalPrice = typeof overrides?.price === 'number' && !isNaN(overrides.price) ? overrides.price : pendingReq.price;
        
        // Immediately remove from local pending state so UI updates instantly
        setPendingRequests(prev => prev.filter(p => p.id !== pendingReq.id));

        // Broadcast to all other devices immediately so it disappears from pending lists
        try {
            broadcastEvent('pending_change', { action: 'DELETE', id: pendingReq.id });
        } catch (bErr) {
            console.warn("Broadcast pending convert failed:", bErr);
        }

        // Delete from pending_requests DB table FIRST before adding official request
        const { error: delErr } = await supabase.from('pending_requests').delete().eq('id', pendingReq.id);
        if (delErr) {
            console.error("Failed to cleanup pending request in database:", delErr);
        }
        
        // Preserve original creator ID and record collector info
        const creatorId = pendingReq.employee_id || authUser?.id || '';
        const collectorId = authUser?.id || '';
        const creatorEmp = employees.find(e => e.id === creatorId);
        const collectorEmp = employees.find(e => e.id === collectorId);

        const creatorName = creatorEmp?.name || '';
        const collectorName = collectorEmp?.name || authUser?.name || '';

        // Create official inspection request with clean SERIAL request_number
        const officialRequest = await addRequestOptimized({
            clientName: clientName,
            clientPhone: clientPhone,
            carMakeId: pendingReq.car_make_id || '',
            carModelId: pendingReq.car_model_id || '',
            carYear: pendingReq.car_year || new Date().getFullYear(),
            plateNumber: pendingReq.plate_number || null,
            plateNumberEn: pendingReq.plate_number_en || null,
            vin: pendingReq.vin || null,
            carSnapshot: pendingReq.car_snapshot,
            inspectionTypeId: pendingReq.inspection_type_id,
            paymentType: paymentMethod,
            paymentNote: pendingReq.payment_note || '',
            splitPaymentDetails: splitPaymentDetails || null,
            price: finalPrice,
            status: RequestStatus.NEW,
            employeeId: creatorId,
            broker: pendingReq.broker || null,
            createdAt: now,
        });

        const pendingEnteredName = (pendingReq.client_name || '').trim();
        const collectedName = (clientName || '').trim();
        const cleanPhoneCheck = (clientPhone || '').trim();
        const isDifferentPendingName = Boolean(
            pendingEnteredName &&
            collectedName &&
            cleanPhoneCheck !== '0000000000' &&
            pendingEnteredName !== collectedName
        );

        // Store creator & collector info (and name suggestion memory if collected with a different name) in inspection_data
        const updatedInspectionData: Record<string, any> = {
            ...(officialRequest.inspection_data || {}),
            created_by_employee_id: creatorId,
            created_by_employee_name: creatorName,
            collected_by_employee_id: collectorId,
            collected_by_employee_name: collectorName,
            collected_at: now,
            ...(isDifferentPendingName ? {
                pending_name_suggestion: {
                    suggested_name: pendingEnteredName,
                    original_name: collectedName,
                    entered_by_name: creatorName || 'موظف الاستقبال',
                    entered_at: pendingReq.created_at || now,
                    dismissed: false
                }
            } : {})
        };

        const { error: updateErr } = await supabase.from('inspection_requests').update({
            inspection_data: updatedInspectionData,
            employee_id: creatorId
        }).eq('id', officialRequest.id);

        if (!updateErr) {
            officialRequest.inspection_data = updatedInspectionData;
            officialRequest.employee_id = creatorId;
            setRequests(prev => prev.map(r => r.id === officialRequest.id ? { ...r, inspection_data: updatedInspectionData, employee_id: creatorId } : r));
        }

        // If collected with the new/edited name (not differing from pending) for a real client, ensure DB clients.name is also synced
        if (!isDifferentPendingName && collectedName && cleanPhoneCheck !== '0000000000' && officialRequest.client_id) {
            try {
                const { data: dbClient } = await supabase
                    .from('clients')
                    .select('*')
                    .eq('id', officialRequest.client_id)
                    .maybeSingle();
                if (dbClient && !dbClient.is_system_default && dbClient.phone !== '0000000000' && (dbClient.name || '').trim() !== collectedName) {
                    const currentHist = Array.isArray(dbClient.name_history) ? dbClient.name_history : [];
                    const lastEntry = currentHist[currentHist.length - 1];
                    const nextHist = (!lastEntry || lastEntry.old_name !== (dbClient.name || '').trim() || lastEntry.new_name !== collectedName)
                        ? [
                            ...currentHist,
                            {
                                old_name: (dbClient.name || '').trim(),
                                new_name: collectedName,
                                changed_at: now,
                                changed_by: collectorName || authUser?.name || 'مستخدم النظام'
                            }
                        ]
                        : currentHist;
                    const { error: cliUpdErr } = await supabase
                        .from('clients')
                        .update({ name: collectedName, name_history: nextHist } as any)
                        .eq('id', dbClient.id);
                    if (!cliUpdErr) {
                        const updatedClient = { ...dbClient, name: collectedName, name_history: nextHist } as Client;
                        setClients(prev => prev.some(c => c.id === updatedClient.id)
                            ? prev.map(c => c.id === updatedClient.id ? { ...c, ...updatedClient } : c)
                            : [updatedClient, ...prev]
                        );
                        if (setLastUpdatedClient) setLastUpdatedClient(updatedClient);
                        broadcastEvent('client_change', { action: 'UPDATE', record: updatedClient });
                    }
                }
            } catch (syncErr) {
                console.warn('Could not sync client DB name after pending conversion:', syncErr);
            }
        }

        // Broadcast to all other devices in real-time immediately via active channel
        broadcastEvent('official_request_change', { action: 'INSERT', record: officialRequest });

        return officialRequest;
    }, [addRequestOptimized, authUser, employees, setPendingRequests, setRequests, setClients, setLastUpdatedClient, broadcastEvent]);


    // --- CLIENTS ---
    const ensureLocalClient = useCallback((client: Client) => {
        setClients(prev => prev.some(c => c.id === client.id) ? prev : [...prev, client]);
    }, [setClients]);

    const addClient = useCallback(async (client: Client): Promise<Client> => {
        const { inspection_requests, ...insertData } = client;

        // If this client is being set as the system default, unset any others first
        if (insertData.is_system_default) {
            const { error: unsetError } = await supabase
                .from('clients')
                .update({ is_system_default: false } as any)
                .eq('is_system_default', true);
            
            if (unsetError) console.error("Failed to unset previous system default client:", unsetError);
        }

        const { data, error } = await supabase.from('clients').insert(insertData as any).select().single();
        if (error) throw error;
        
        const newClient = data as Client;
        setClients(prev => {
            let newClients = [...prev, newClient];
            if (insertData.is_system_default) {
                // Also update local state for others to be false
                newClients = newClients.map(c => c.id !== newClient.id ? { ...c, is_system_default: false } : c);
            }
            return newClients;
        });
        return newClient;
    }, [setClients]);

    const updateClient = useCallback(async (client: Client) => {
        const { inspection_requests, ...updateData } = client;
        let finalUpdateData: any = { ...updateData };

        // If client name has changed and name_history was not already updated, record the old name
        try {
            const { data: currentDbClient } = await supabase.from('clients').select('name, name_history').eq('id', client.id).maybeSingle();
            if (currentDbClient && currentDbClient.name && client.name && currentDbClient.name.trim() !== client.name.trim()) {
                const currentHist = Array.isArray(currentDbClient.name_history) ? currentDbClient.name_history : [];
                // Check if this specific change is not already at the end of history
                const lastEntry = currentHist[currentHist.length - 1];
                if (!lastEntry || lastEntry.old_name !== currentDbClient.name.trim() || lastEntry.new_name !== client.name.trim()) {
                    const newHistory = [
                        ...currentHist,
                        {
                            old_name: currentDbClient.name.trim(),
                            new_name: client.name.trim(),
                            changed_at: new Date().toISOString(),
                            changed_by: authUser?.name || 'مستخدم النظام'
                        }
                    ];
                    finalUpdateData.name_history = newHistory;
                    client.name_history = newHistory;
                }
            }
        } catch (e) {
            console.warn("Could not check client previous name:", e);
        }

        // If this client is being set as the system default, unset any others first
        if (finalUpdateData.is_system_default) {
            const { error: unsetError } = await supabase
                .from('clients')
                .update({ is_system_default: false } as any)
                .neq('id', client.id)
                .eq('is_system_default', true);
            
            if (unsetError) console.error("Failed to unset previous system default client:", unsetError);
        }

        const { error } = await supabase.from('clients').update(finalUpdateData as any).eq('id', client.id);
        if (error) throw error;
        
        setClients(prev => {
            let newClients = prev.map(c => c.id === client.id ? { ...c, ...client, name_history: finalUpdateData.name_history || c.name_history } : c);
            if (finalUpdateData.is_system_default) {
                // Also update local state for others to be false
                newClients = newClients.map(c => c.id !== client.id ? { ...c, is_system_default: false } : c);
            }
            return newClients;
        });

        const fullUpdatedClient = { ...client, name_history: finalUpdateData.name_history || client.name_history };
        if (setLastUpdatedClient) setLastUpdatedClient(fullUpdatedClient);

        // Broadcast to all other devices in real-time immediately
        broadcastEvent('client_change', { action: 'UPDATE', record: fullUpdatedClient });
    }, [authUser, setClients, setLastUpdatedClient, broadcastEvent]);

    const deleteClient = useCallback(async (id: string) => {
        const { count } = await supabase.from('inspection_requests').select('id', { count: 'exact', head: true }).eq('client_id', id);
        if (count && count > 0) throw new Error('لا يمكن حذف عميل لديه طلبات فحص.');
        const { error } = await supabase.from('clients').delete().eq('id', id);
        if (error) throw error;
        setClients(prev => prev.filter(c => c.id !== id));
    }, [setClients]);


    // --- CARS ---
    const addCar = useCallback(async (car: Car): Promise<Car> => {
        const { data, error } = await supabase.from('cars').insert(car).select().single();
        if (error) throw error;
        setCars(prev => [...prev, data as Car]);
        return data as Car;
    }, [setCars]);


    // --- INSPECTION TYPES ---
    const addInspectionType = useCallback(async (type: Omit<InspectionType, 'id'>): Promise<InspectionType> => {
        const { data, error } = await supabase.from('inspection_types').insert(type).select().single();
        if (error) throw error;
        setInspectionTypes(prev => [...prev, data as InspectionType]);
        return data as InspectionType;
    }, [setInspectionTypes]);

    const updateInspectionType = useCallback(async (type: InspectionType) => {
        const { error } = await supabase.from('inspection_types').update(type).eq('id', type.id);
        if (error) throw error;
        setInspectionTypes(prev => prev.map(t => t.id === type.id ? type : t));
    }, [setInspectionTypes]);

    const deleteInspectionType = useCallback(async (id: string) => {
        const { error } = await supabase.from('inspection_types').delete().eq('id', id);
        if (error) throw error;
        setInspectionTypes(prev => prev.filter(t => t.id !== id));
    }, [setInspectionTypes]);


    // --- FINDING CATEGORIES ---
    const addFindingCategory = useCallback(async (category: Omit<CustomFindingCategory, 'id'>): Promise<CustomFindingCategory> => {
        const { data, error } = await supabase.from('custom_finding_categories').insert(category).select().single();
        if (error) throw error;
        setCustomFindingCategories(prev => [...prev, data as CustomFindingCategory]);
        return data as CustomFindingCategory;
    }, [setCustomFindingCategories]);

    const updateFindingCategory = useCallback(async (category: CustomFindingCategory) => {
        const { error } = await supabase.from('custom_finding_categories').update(category).eq('id', category.id);
        if (error) throw error;
        setCustomFindingCategories(prev => prev.map(c => c.id === category.id ? category : c));
    }, [setCustomFindingCategories]);

    const deleteFindingCategory = useCallback(async (id: string) => {
        const { error } = await supabase.from('custom_finding_categories').delete().eq('id', id);
        if (error) throw error;
        setCustomFindingCategories(prev => prev.filter(c => c.id !== id));
        setPredefinedFindings(prev => prev.filter(f => f.category_id !== id));
    }, [setCustomFindingCategories, setPredefinedFindings]);


    // --- PREDEFINED FINDINGS ---
    const addPredefinedFinding = useCallback(async (finding: Omit<PredefinedFinding, 'id'>): Promise<PredefinedFinding> => {
        const { data, error } = await supabase.from('predefined_findings').insert(finding).select().single();
        if (error) throw error;
        setPredefinedFindings(prev => [...prev, data as PredefinedFinding]);
        return data as PredefinedFinding;
    }, [setPredefinedFindings]);

    const updatePredefinedFinding = useCallback(async (finding: PredefinedFinding) => {
        const { error } = await supabase.from('predefined_findings').update(finding).eq('id', finding.id);
        if (error) throw error;
        setPredefinedFindings(prev => prev.map(f => f.id === finding.id ? finding : f));
    }, [setPredefinedFindings]);

    const deletePredefinedFinding = useCallback(async (id: string) => {
        const { error } = await supabase.from('predefined_findings').delete().eq('id', id);
        if (error) throw error;
        setPredefinedFindings(prev => prev.filter(f => f.id !== id));
    }, [setPredefinedFindings]);


    // --- CAR MAKES & MODELS ---
    const addCarMake = useCallback(async (make: Omit<CarMake, 'id'>): Promise<CarMake> => {
        const { data, error } = await supabase.from('car_makes').insert(make).select().single();
        if (error) throw error;
        setCarMakes(prev => [...prev, data as CarMake]);
        return data as CarMake;
    }, [setCarMakes]);

    const addCarMakesBulk = useCallback(async (makes: Omit<CarMake, 'id'>[]): Promise<void> => {
        const { data, error } = await supabase.from('car_makes').insert(makes).select();
        if (error) throw error;
        setCarMakes(prev => [...prev, ...data as CarMake[]]);
    }, [setCarMakes]);

    const updateCarMake = useCallback(async (make: CarMake) => {
        const { error } = await supabase.from('car_makes').update(make).eq('id', make.id);
        if (error) throw error;
        setCarMakes(prev => prev.map(m => m.id === make.id ? make : m));
    }, [setCarMakes]);

    const deleteCarMake = useCallback(async (id: string) => {
        const { error } = await supabase.from('car_makes').delete().eq('id', id);
        if (error) throw error;
        setCarMakes(prev => prev.filter(m => m.id !== id));
        setCarModels(prev => prev.filter(m => m.make_id !== id));
    }, [setCarMakes, setCarModels]);

    const deleteAllCarMakes = useCallback(async () => {
        const { error } = await supabase.from('car_makes').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        if (error) throw error;
        setCarMakes([]);
        setCarModels([]);
    }, [setCarMakes, setCarModels]);

    const deleteModelsByMakeId = useCallback(async (makeId: string) => {
        const { error } = await supabase.from('car_models').delete().eq('make_id', makeId);
        if (error) throw error;
        setCarModels(prev => prev.filter(m => m.make_id !== makeId));
    }, [setCarModels]);

    const addCarModel = useCallback(async (model: Omit<CarModel, 'id'>): Promise<CarModel> => {
        const { data, error } = await supabase.from('car_models').insert(model).select().single();
        if (error) throw error;
        setCarModels(prev => [...prev, data as CarModel]);
        return data as CarModel;
    }, [setCarModels]);

    const addCarModelsBulk = useCallback(async (models: Omit<CarModel, 'id'>[]): Promise<void> => {
        const { data, error } = await supabase.from('car_models').insert(models).select();
        if (error) throw error;
        setCarModels(prev => [...prev, ...data as CarModel[]]);
    }, [setCarModels]);

    const updateCarModel = useCallback(async (model: CarModel) => {
        const { error } = await supabase.from('car_models').update(model).eq('id', model.id);
        if (error) throw error;
        setCarModels(prev => prev.map(m => m.id === model.id ? model : m));
    }, [setCarModels]);

    const deleteCarModel = useCallback(async (id: string) => {
        const { error } = await supabase.from('car_models').delete().eq('id', id);
        if (error) throw error;
        setCarModels(prev => prev.filter(m => m.id !== id));
    }, [setCarModels]);

    const findOrCreateCarMake = useCallback(async (name: string): Promise<CarMake> => {
        const searchTerm = name.trim().toLowerCase();
        let { data: existingMake } = await supabase.from('car_makes').select('*').or(`name_en.ilike.%${searchTerm}%,name_ar.ilike.%${searchTerm}%`).maybeSingle();
        if (existingMake) return existingMake;
        return addCarMake({ name_ar: name, name_en: name });
    }, [addCarMake]);

    const findOrCreateCarModel = useCallback(async (name: string, makeId: string): Promise<CarModel> => {
        const searchTerm = name.trim().toLowerCase();
        let { data: existingModel } = await supabase.from('car_models').select('*').eq('make_id', makeId).or(`name_en.ilike.%${searchTerm}%,name_ar.ilike.%${searchTerm}%`).maybeSingle();
        if (existingModel) return existingModel;
        return addCarModel({ name_ar: name, name_en: name, make_id: makeId });
    }, [addCarModel]);


    // --- BROKERS ---
    const addBroker = useCallback(async (broker: Omit<Broker, 'id'>): Promise<Broker> => {
        const brokerWithAudit = {
            ...broker,
            created_by: authUser?.id,
            created_by_name: authUser?.name
        };
        const { data, error } = await supabase.from('brokers').insert(brokerWithAudit).select().single();
        if (error) throw error;
        setBrokers(prev => [...prev, data as Broker]);
        return data as Broker;
    }, [authUser, setBrokers]);

    const updateBroker = useCallback(async (broker: Broker) => {
        const { error } = await supabase.from('brokers').update(broker).eq('id', broker.id);
        if (error) throw error;
        setBrokers(prev => prev.map(b => b.id === broker.id ? broker : b));
    }, [setBrokers]);

    const deleteBroker = useCallback(async (id: string) => {
        const { error } = await supabase.from('brokers').delete().eq('id', id);
        if (error) throw error;
        setBrokers(prev => prev.filter(b => b.id !== id));
    }, [setBrokers]);


    // --- EMPLOYEES ---
    const addEmployee = useCallback(async (employeeData: Omit<Employee, 'id'>): Promise<Employee | undefined> => {
        const { data, error } = await supabase.functions.invoke('create-user', { body: employeeData });
        if (error || data?.error) throw new Error(data?.error || error?.message);
        if (data && data.employee) {
            setEmployees(prev => [...prev, data.employee]);
            return data.employee;
        }
    }, [setEmployees]);

    const updateEmployee = useCallback(async (employeeUpdate: Pick<Employee, 'id'> & Partial<Omit<Employee, 'id'>> & { resetPassword?: boolean }) => {
        const { id, resetPassword, ...updateData } = employeeUpdate;
        if (resetPassword) {
            const emp = employees.find(e => e.id === id);
            if (emp) await supabase.auth.resetPasswordForEmail(emp.email);
            return;
        }
        const { data, error } = await supabase.from('employees').update(updateData).eq('id', id).select().single();
        if (error) throw error;
        if (data) {
            setEmployees(prev => prev.map(e => e.id === id ? data : e));
            if (authUser && authUser.id === id) {
                setAuthUser(prev => prev ? ({ ...prev, ...data }) : data);
            }
        }
        return data ?? undefined;
    }, [authUser, employees, setEmployees, setAuthUser]);

    const adminChangePassword = useCallback(async (userId: string, newPassword: string) => {
        const { data, error } = await supabase.functions.invoke('update-user-password', { body: { userId, newPassword } });
        if (error || data?.error) throw new Error(data?.error || error?.message);
    }, []);

    const deleteEmployee = useCallback(async (id: string) => {
        const { error } = await supabase.functions.invoke('delete-user', { body: { userId: id } });
        if (error) throw error;
        setEmployees(prev => prev.filter(e => e.id !== id));
    }, [setEmployees]);


    // --- EXPENSES & REVENUES ---
    const addExpense = useCallback(async (expense: Omit<Expense, 'id'>) => {
        const { error } = await supabase.from('expenses').insert(expense);
        if (error) throw error;
        fetchRequests();
    }, [fetchRequests]);

    const updateExpense = useCallback(async (expense: Expense) => {
        const { error } = await supabase.from('expenses').update(expense).eq('id', expense.id);
        if (error) throw error;
        fetchRequests();
    }, [fetchRequests]);

    const deleteExpense = useCallback(async (id: string) => {
        const { error } = await supabase.from('expenses').delete().eq('id', id);
        if (error) throw error;
        setExpenses(prev => prev.filter(e => e.id !== id));
    }, [setExpenses]);

    const addRevenue = useCallback(async (revenue: Omit<Revenue, 'id'>) => {
        const payload = { date: revenue.date, category: revenue.category, description: revenue.description, amount: revenue.amount, payment_method: revenue.payment_method, employee_id: revenue.employeeId, employee_name: revenue.employeeName };
        const { error } = await supabase.from('other_revenues').insert(payload);
        if (error) throw error;
    }, []);

    const deleteRevenue = useCallback(async (id: string) => {
        const { error } = await supabase.from('other_revenues').delete().eq('id', id);
        if (error) throw error;
    }, []);


    // --- MESSAGES ---
    const sendInternalMessage = useCallback(async (message: Omit<InternalMessage, 'id' | 'created_at' | 'sender_id' | 'sender_name' | 'is_read'>) => {
        if (!authUser) return;
        const { error } = await supabase.from('internal_messages').insert({ ...message, sender_id: authUser.id, sender_name: authUser.name, is_read: false });
        if (error) throw error;
    }, [authUser]);

    const markMessageAsRead = useCallback(async (id: string) => {
        const { error } = await supabase.from('internal_messages').update({ is_read: true }).eq('id', id);
        if (error) throw error;
        setUnreadMessagesCount(prev => Math.max(0, prev - 1));
    }, [setUnreadMessagesCount]);

    const markWhatsAppAsRead = useCallback(async (id: number) => {
        const { error } = await supabase.from('whatsapp_messages').update({ is_read: true }).eq('id', id);
        if (error) throw error;
        setWhatsappMessages(prev => prev.map(m => m.id === id ? { ...m, is_read: true } : m));
        setUnreadWhatsAppCount(prev => Math.max(0, prev - 1));
    }, [setWhatsappMessages, setUnreadWhatsAppCount]);

    const deleteWhatsAppMessages = useCallback(async (olderThanDays?: number) => {
        try {
            let query = supabase.from('whatsapp_messages').delete();
            
            if (olderThanDays) {
                const date = new Date();
                date.setDate(date.getDate() - olderThanDays);
                query = query.lt('created_at', date.toISOString());
            } else {
                // Supabase requires at least one filter for delete
                query = query.not('id', 'is', null);
            }
            
            const { error } = await query;
            if (error) throw error;

            if (olderThanDays) {
                const date = new Date();
                date.setDate(date.getDate() - olderThanDays);
                setWhatsappMessages(prev => prev.filter(m => new Date(m.created_at) >= date));
                // Recalculate unread count
                setUnreadWhatsAppCount(prev => {
                    // We can't easily know how many unread were deleted without filtering the current state
                    return 0; // We'll let the caller or a separate effect handle it, or we can just recalculate it here.
                });
            } else {
                setWhatsappMessages([]);
                setUnreadWhatsAppCount(0);
            }
            addNotification({ title: 'نجاح', message: 'تم مسح الرسائل بنجاح', type: 'success' });
        } catch (error) {
            console.error('Error deleting WhatsApp messages:', error);
            addNotification({ title: 'خطأ', message: 'حدث خطأ أثناء مسح الرسائل', type: 'error' });
            throw error;
        }
    }, [setWhatsappMessages, setUnreadWhatsAppCount, addNotification]);


    // --- TECHNICIANS ---
    const addTechnician = useCallback(async (tech: Omit<Technician, 'id'>): Promise<Technician> => {
        const { data, error } = await supabase.from('technicians').insert(tech).select().single();
        if (error) throw error;
        setTechnicians(prev => [...prev, data as Technician]);
        return data as Technician;
    }, [setTechnicians]);

    const updateTechnician = useCallback(async (tech: Technician) => {
        const { error } = await supabase.from('technicians').update(tech).eq('id', tech.id);
        if (error) throw error;
        setTechnicians(prev => prev.map(t => t.id === tech.id ? tech : t));
    }, [setTechnicians]);

    const deleteTechnician = useCallback(async (id: string) => {
        const { error } = await supabase.from('technicians').delete().eq('id', id);
        if (error) throw error;
        setTechnicians(prev => prev.filter(t => t.id !== id));
    }, [setTechnicians]);


    // --- RESERVATIONS ---
    const addReservation = useCallback(async (reservation: Omit<Reservation, 'id' | 'created_at' | 'status'>): Promise<Reservation> => {
        const creatorName = (reservation as any).created_by_name || authUser?.name || 'النظام';
        const noteTag = `[أنشأ بواسطة: ${creatorName}]`;
        const updatedNotes = reservation.notes 
            ? (reservation.notes.includes('[أنشأ بواسطة:') ? reservation.notes : `${reservation.notes}\n${noteTag}`)
            : noteTag;

        const payload = {
            ...reservation,
            notes: updatedNotes,
            status: 'new'
        };

        let data: any = null;
        let error: any = null;

        try {
            const res = await supabase.from('reservations').insert({ ...payload, created_by_name: creatorName }).select().single();
            data = res.data;
            error = res.error;
        } catch (e) {
            error = e;
        }

        if (error) {
            const res = await supabase.from('reservations').insert(payload).select().single();
            if (res.error) throw res.error;
            data = res.data;
        }

        const newReservation = { ...data, created_by_name: creatorName } as Reservation;
        setReservations(prev => [newReservation, ...prev]);
        addNotification({ title: 'نجاح', message: 'تمت إضافة الحجز.', type: 'success' });
        createActivityLog('إضافة حجز', `قام ${creatorName} بإضافة حجز جديد للعميل: ${reservation.client_name}`);
        return newReservation;
    }, [addNotification, authUser, createActivityLog, setReservations]);

    const updateReservationStatus = useCallback(async (id: string, status: 'new' | 'confirmed' | 'converted' | 'cancelled') => {
        const { error } = await supabase.from('reservations').update({ status }).eq('id', id);
        if (error) throw error;
        setReservations(prev => prev.map(r => r.id === id ? { ...r, status } : r));
    }, [setReservations]);

    const updateReservation = useCallback(async (id: string, data: Partial<Omit<Reservation, 'id' | 'created_at'>>) => {
        const { error } = await supabase.from('reservations').update(data).eq('id', id);
        if (error) throw error;
        setReservations(prev => prev.map(r => r.id === id ? { ...r, ...data } : r));
        addNotification({ title: 'تم التحديث', message: 'تم تحديث بيانات الحجز بنجاح.', type: 'success' });
    }, [addNotification, setReservations]);

    const deleteReservation = useCallback(async (id: string) => {
        const { error } = await supabase.from('reservations').delete().eq('id', id);
        if (error) throw error;
        setReservations(prev => prev.filter(r => r.id !== id));
    }, [setReservations]);

    return {
        updateRequest, updateRequestAndAssociatedData, deleteRequest, deleteRequestsBatch, addRequest, addRequestOptimized,
        addPendingRequest, updatePendingRequest, deletePendingRequest, convertPendingToOfficialRequest,
        ensureLocalClient, addClient, updateClient, deleteClient,
        addCar,
        addInspectionType, updateInspectionType, deleteInspectionType,
        addFindingCategory, updateFindingCategory, deleteFindingCategory,
        addPredefinedFinding, updatePredefinedFinding, deletePredefinedFinding,
        addCarMake, addCarMakesBulk, updateCarMake, deleteCarMake, deleteAllCarMakes, deleteModelsByMakeId, findOrCreateCarMake,
        addCarModel, addCarModelsBulk, updateCarModel, deleteCarModel, findOrCreateCarModel,
        addBroker, updateBroker, deleteBroker,
        addEmployee, updateEmployee, adminChangePassword, deleteEmployee,
        addExpense, updateExpense, deleteExpense,
        addRevenue, deleteRevenue,
        sendInternalMessage, markMessageAsRead, markWhatsAppAsRead, deleteWhatsAppMessages,
        addTechnician, updateTechnician, deleteTechnician,
        addReservation, updateReservationStatus, updateReservation, deleteReservation,
        sendSystemNotification, createActivityLog
    };
};
