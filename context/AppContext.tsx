
import React, { createContext, useState, useContext, ReactNode, useEffect, useCallback, useMemo, useRef } from 'react';
import useLocalStorage from '../hooks/useLocalStorage';
import { supabase, createTemporaryClient } from '../lib/supabaseClient';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
    InspectionRequest, Client, Car, CarMake, CarModel, InspectionType,
    Broker, CustomFindingCategory, PredefinedFinding, Settings, Employee,
    SettingsPage, Notification, ConfirmModalState, Permission, Note, Page, AppNotification,
    Expense, Revenue, RequestStatus, ActivityLog, PERMISSIONS, UserPreferences, InternalMessage, Technician,
    FinancialStats, ArchiveResult, PaymentType, PayrollDraft, PayrollItem, Reservation, WhatsAppMessage, PendingRequest
} from '../types';
import { mockSettings } from '../data/mockData';
import { uuidv4, estimateObjectSize, compressImageToBase64, cleanJsonString, compressImageFile, arabicToEnglishNumerals, getCurrentShiftRange, getPlateSearchVariations } from '../lib/utils';
import { AppContextType, CarHistoryResult } from './types';
import { useNavigationScope } from './scopes/useNavigationScope';
import { useThemeScope } from './scopes/useThemeScope';
import { useDataScope } from './scopes/useDataScope';
import { useActionsScope } from './scopes/useActionsScope';
import { REQUESTS_PAGE_SIZE, LIGHTWEIGHT_REQUEST_COLUMNS, INACTIVITY_LIMIT_MS, PERSONAL_SETTING_KEYS, ROOT_PAGES, PARENT_MAP } from './constants';


const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const authUserRef = useRef<Employee | null>(null);
    const realtimeStatusRef = useRef<'connected' | 'connecting' | 'disconnected'>('disconnected');

    const {
        page, setPage, goBack, history, setHistory, isFocusMode, setIsFocusMode,
        hasUnsavedChanges, setHasUnsavedChanges, isMailboxOpen, setIsMailboxOpen,
        confirmModalState, showConfirmModal, hideConfirmModal,
        expandedArchiveCarId, setExpandedArchiveCarId, deferredPrompt, installPwa
    } = useNavigationScope();

    // --- OPTIMIZATION: Initialize authUser directly from localStorage if available ---
    const [authUser, setAuthUser] = useState<Employee | null>(() => {
        try {
            const cached = localStorage.getItem('cached_authUser');
            return cached ? JSON.parse(cached) : null;
        } catch {
            return null;
        }
    });

    // Only show global loading if we don't have a cached user. 
    // If we have a cached user, we show the UI immediately while verifying in background.
    const [isLoading, setIsLoading] = useState(!authUser);

    const [isCreatingRequest, setIsCreatingRequest] = useState(false);
    const [isSessionError, setIsSessionError] = useState(false);
    const [isOnline, setIsOnline] = useState(navigator.onLine);
    const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected');

    const channelRef = useRef<RealtimeChannel | null>(null);
    const notificationsChannelRef = useRef<RealtimeChannel | null>(null);
    const messagesChannelRef = useRef<RealtimeChannel | null>(null);
    const reconnectTimeoutRef = useRef<number | null>(null);

    const [selectedRequestId, setSelectedRequestId] = useLocalStorage<string | null>('selectedRequestId', null);
    const [selectedClientId, setSelectedClientId] = useLocalStorage<string | null>('selectedClientId', null);

    // Initialize from URL params if present (e.g. for print window)
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const requestIdParam = params.get('requestId') || params.get('id');
        if (requestIdParam && requestIdParam !== selectedRequestId) {
            setSelectedRequestId(requestIdParam);
        }
    }, [setSelectedRequestId]);

    // Sync selectedRequestId to URL
    useEffect(() => {
        if (selectedRequestId && (page === 'fill-request' || page === 'print-report')) {
            const params = new URLSearchParams(window.location.search);
            if (params.get('id') !== selectedRequestId) {
                params.set('id', selectedRequestId);
                const newUrl = `${window.location.pathname}?${params.toString()}`;
                window.history.replaceState(window.history.state, '', newUrl);
            }
        }
    }, [selectedRequestId, page]);

    const dataScope = useDataScope(authUser);
    const {
        requests, setRequests,
        pendingRequests, setPendingRequests,
        requestsOffset, setRequestsOffset,
        hasMoreRequests, setHasMoreRequests,
        isLoadingMore, setIsLoadingMore,
        searchedRequests, setSearchedRequests,
        searchQuery, setSearchQuery,
        highlightedRequestId, triggerHighlight,
        incomingRequest, setIncomingRequest,
        lastRemoteDeleteId, setLastRemoteDeleteId,
        clients, setClients,
        cars, setCars,
        carMakes, setCarMakes,
        carModels, setCarModels,
        loadedMakesForModels,
        brokers, setBrokers,
        employees, setEmployees,
        technicians, setTechnicians,
        expenses, setExpenses,
        inspectionTypes, setInspectionTypes,
        customFindingCategories, setCustomFindingCategories,
        predefinedFindings, setPredefinedFindings,
        notifications, setNotifications,
        appNotifications, setAppNotifications,
        reservations, setReservations,
        systemLogs, setSystemLogs,
        unreadMessagesCount, setUnreadMessagesCount,
        whatsappMessages, setWhatsappMessages,
        unreadWhatsAppCount, setUnreadWhatsAppCount,
        latestWhatsAppMessage, setLatestWhatsAppMessage,
        onlineEmployeeIds, setOnlineEmployeeIds,
        onlineStaffMap, setOnlineStaffMap,
        lastSeenStaffMap, setLastSeenStaffMap,
        activeStaffAlert, setActiveStaffAlert,
        dismissActiveStaffAlert,
        financialReport, setFinancialReport,
        isRefreshing, setIsRefreshing,
        fetchRequests,
        syncDeltas,
        fetchCarModelsByMake,
        fetchCarMakes,
        ensureEntitiesLoaded,
        refreshEntitiesForRequests,
        createActivityLog,
        addNotification,
        markNotificationAsRead,
        deleteNotification,
        markAllNotificationsAsRead,
        fetchRequestByRequestNumber,
        fetchRequestsByDateRange,
        fetchRequestsCount,
        fetchClientsCount,
        fetchPaperArchiveRequests,
        fetchAllPaperArchiveRequests,
        fetchClientsWithDebtIds,
        searchReservations,
        lastUpdatedRequest, setLastUpdatedRequest,
        lastUpdatedClient, setLastUpdatedClient,
        lastUpdatedCar, setLastUpdatedCar,
        systemDefaultClient
    } = dataScope;

    const {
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
        addEmployee, updateEmployee: originalUpdateEmployee, adminChangePassword, deleteEmployee,
        addExpense, updateExpense, deleteExpense,
        addRevenue, deleteRevenue,
        sendInternalMessage, markMessageAsRead, markWhatsAppAsRead, deleteWhatsAppMessages,
        addTechnician, updateTechnician, deleteTechnician,
        addReservation, updateReservationStatus, updateReservation, deleteReservation, sendSystemNotification
    } = useActionsScope(
        requests, setRequests, pendingRequests, setPendingRequests, setSearchedRequests, setClients, setCars, setCarMakes, setCarModels,
        setBrokers, employees, setEmployees, setTechnicians, setExpenses, setInspectionTypes,
        setCustomFindingCategories, setPredefinedFindings, setReservations, setUnreadMessagesCount,
        setWhatsappMessages, setUnreadWhatsAppCount,
        setSystemLogs, authUser, setAuthUser, addNotification, createActivityLog, fetchRequests,
        channelRef,
        setLastUpdatedRequest,
        setLastUpdatedClient,
        setLastUpdatedCar
    );

    const requestsRef = useRef(requests);
    useEffect(() => { requestsRef.current = requests; }, [requests]);

    // Override updateEmployee to sync with cache if we are updating the current user
    const updateEmployee = useCallback(async (employeeUpdate: any) => {
        const result = await originalUpdateEmployee(employeeUpdate);
        if (result && authUser && result.id === authUser.id) {
            const updatedUser = { ...authUser, ...result };
            setAuthUser(updatedUser);
            localStorage.setItem('cached_authUser', JSON.stringify(updatedUser));
        }
        return result;
    }, [authUser, originalUpdateEmployee]);

    const can = useCallback((permission: Permission): boolean => {
        if (!authUser) return false;
        if (authUser.role === 'general_manager') return true;
        return (authUser.permissions || []).includes(permission);
    }, [authUser]);

    const {
        theme, toggleTheme, themeSetting, setThemeSetting,
        settingsPage, setSettingsPage, settings, setSettings, updateSettings,
        globalSettings, setGlobalSettings, isSetupComplete, setIsSetupComplete,
        isSettingsLoaded, setIsSettingsLoaded, isInitializedFromCache
    } = useThemeScope(authUser, setAuthUser, can);

    const [initialRequestModalState, setInitialRequestModalState] = useState<'new' | null>(null);
    const [newRequestSuccessState, setNewRequestSuccessState] = useState<{ isOpen: boolean; requestNumber: number | string | null; requestId: string | null; showWhatsAppButton?: boolean; }>({ isOpen: false, requestNumber: null, requestId: null, showWhatsAppButton: false });
    const [whatsappSuccessModal, setWhatsappSuccessModal] = useState<{ isOpen: boolean; clientName: string; phone: string; }>({ isOpen: false, clientName: '', phone: '' });
    const [shouldPrintDraft, setShouldPrintDraft] = useState(false);

    const isManualLogout = useRef(false);
    const [whatsappApiStatus, setWhatsappApiStatus] = useState<'connected' | 'disconnected' | 'checking'>('disconnected');

    // Sync refs
    useEffect(() => { authUserRef.current = authUser; }, [authUser]);
    useEffect(() => { realtimeStatusRef.current = realtimeStatus; }, [realtimeStatus]);

    // --- DATABASE USAGE TRACKING ---
    const [currentDbUsage, setCurrentDbUsage] = useState(0);
    const [currentStorageUsage, setCurrentStorageUsage] = useState(0);

    useEffect(() => {
        const totalSize = estimateObjectSize(requests) + estimateObjectSize(clients) + estimateObjectSize(cars);
        setCurrentDbUsage(totalSize);
    }, [requests, clients, cars]);


    // Make logout available
    const logout = useCallback(async () => {
        isManualLogout.current = true;

        const performLogout = async () => {
            setHasUnsavedChanges(false);
            try {
                const { error } = await supabase.auth.signOut();
                if (error) {
                    throw error;
                }
            } catch (error: any) {
                console.error("Supabase sign out error:", error);
                addNotification({ title: 'خطأ في الشبكة', message: 'فشل تسجيل الخروج من الخادم. سيتم تسجيل خروجك محلياً.', type: 'warning' });
            } finally {
                // Clear state
                setAuthUser(null);
                setHistory(['dashboard']);

                // Clear Persistence
                window.sessionStorage.removeItem('pageHistory');
                localStorage.removeItem('cached_authUser'); // Clear Cached User
                localStorage.removeItem('loginDate');
                localStorage.removeItem('lastActiveTime');

                // Clear Supabase tokens to ensure clean state
                Object.keys(localStorage).forEach((key) => {
                    if (key.startsWith('sb-') || key.includes('supabase')) {
                        localStorage.removeItem(key);
                    }
                });

                setSelectedRequestId(null);
                setSelectedClientId(null);
                setSettingsPage('general');
                setIsFocusMode(false);
                setIsSessionError(false);

                setTimeout(() => { isManualLogout.current = false; }, 1000);
            }
        };

        if (hasUnsavedChanges) {
            showConfirmModal({
                title: 'تسجيل الخروج',
                message: 'لديك تغييرات لم يتم حفظها. هل أنت متأكد من تسجيل الخروج؟ ستفقد أي تعديلات غير محفوظة.',
                onConfirm: performLogout
            });
        } else {
            performLogout();
        }
    }, [hasUnsavedChanges, showConfirmModal, addNotification, setAuthUser, setHistory, setSelectedRequestId, setSelectedClientId, setSettingsPage, setIsFocusMode, setHasUnsavedChanges]);

    const ensureEntitiesLoadedRef = useRef(ensureEntitiesLoaded);
    useEffect(() => { ensureEntitiesLoadedRef.current = ensureEntitiesLoaded; }, [ensureEntitiesLoaded]);
    const refreshEntitiesForRequestsRef = useRef(refreshEntitiesForRequests);
    useEffect(() => { refreshEntitiesForRequestsRef.current = refreshEntitiesForRequests; }, [refreshEntitiesForRequests]);


    const setupRealtimeSubscription = useCallback(async () => {
        if (channelRef.current) return;

        setRealtimeStatus('connecting');

        // Set Auth JWT token on Realtime client so RLS allows postgres_changes events
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.access_token) {
                await supabase.realtime.setAuth(session.access_token);
            }
        } catch (e) {
            console.warn('Realtime setAuth warning:', e);
        }

        const channel = supabase.channel('app-realtime-main')
            .on('broadcast', { event: 'official_request_change' }, (payload) => {
                const { action, record, id } = payload.payload || {};
                if (action === 'INSERT' && record) {
                    const newReq = record as InspectionRequest;
                    setLastUpdatedRequest(newReq);
                    ensureEntitiesLoadedRef.current([newReq]);
                    const { shiftStartIso, shiftEndIso } = getCurrentShiftRange();
                    const isCurrentShift = newReq.created_at >= shiftStartIso && newReq.created_at < shiftEndIso;
                    setRequests(prev => {
                        if (prev.some(r => r.id === newReq.id)) return prev;
                        if (isCurrentShift) {
                            return [newReq, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                        }
                        return prev;
                    });
                    if (isCurrentShift) {
                        setIncomingRequest(newReq);
                        triggerHighlight(newReq.id);
                    }
                } else if (action === 'UPDATE' && record) {
                    const updatedReq = record as InspectionRequest;
                    setLastUpdatedRequest(updatedReq);
                    const isCurrentlyInRequests = requestsRef.current.some(r => r.id === updatedReq.id);
                    setRequests(prev => prev.map(r => r.id === updatedReq.id ? { ...r, ...updatedReq } : r));
                    setSearchedRequests(prev => prev ? prev.map(r => r.id === updatedReq.id ? { ...r, ...updatedReq } : r) : null);
                    if (isCurrentlyInRequests) {
                        triggerHighlight(updatedReq.id);
                    }
                } else if (action === 'DELETE' && id) {
                    setRequests(prev => prev.filter(r => r.id !== id));
                    setSearchedRequests(prev => prev ? prev.filter(r => r.id !== id) : null);
                    setLastRemoteDeleteId(id);
                    setTimeout(() => setLastRemoteDeleteId(null), 1000);
                }
            })
            .on('broadcast', { event: 'client_change' }, (payload) => {
                if (payload.payload?.action === 'UPDATE' && payload.payload?.record) {
                    const updatedClient = payload.payload.record as Client;
                    setLastUpdatedClient(updatedClient);
                    setClients(prev => {
                        const exists = prev.some(c => c.id === updatedClient.id);
                        if (exists) return prev.map(c => c.id === updatedClient.id ? { ...c, ...updatedClient } : c);
                        return [updatedClient, ...prev];
                    });
                }
            })
            .on('broadcast', { event: 'car_change' }, (payload) => {
                if (payload.payload?.action === 'UPDATE' && payload.payload?.record) {
                    const updatedCar = payload.payload.record as Car;
                    setLastUpdatedCar(updatedCar);
                    setCars(prev => {
                        const exists = prev.some(c => c.id === updatedCar.id);
                        if (exists) return prev.map(c => c.id === updatedCar.id ? { ...c, ...updatedCar } : c);
                        return [updatedCar, ...prev];
                    });
                }
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'inspection_requests' },
                async (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newReq = payload.new as InspectionRequest;
                        setLastUpdatedRequest(newReq);
                        localStorage.setItem('lastSyncTimestamp', Date.now().toString());
                        await ensureEntitiesLoadedRef.current([newReq]);
                        const { shiftStartIso, shiftEndIso } = getCurrentShiftRange();
                        const isCurrentShift = newReq.created_at >= shiftStartIso && newReq.created_at < shiftEndIso;
                        setRequests(prev => {
                            const existingReqIndex = prev.findIndex(r => r.id === newReq.id);
                            if (existingReqIndex !== -1) {
                                const updatedPrev = [...prev];
                                updatedPrev[existingReqIndex] = { ...updatedPrev[existingReqIndex], ...newReq };
                                return updatedPrev.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                            }
                            if (isCurrentShift) {
                                return [newReq, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                            }
                            return prev;
                        });
                        if (isCurrentShift) {
                            setIncomingRequest(newReq);
                            triggerHighlight(newReq.id);
                        }
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedReq = payload.new as InspectionRequest;
                        setLastUpdatedRequest(updatedReq);
                        localStorage.setItem('lastSyncTimestamp', Date.now().toString());
                        const prevReq = requestsRef.current.find(r => r.id === updatedReq.id);
                        if (!prevReq || prevReq.client_id !== updatedReq.client_id || prevReq.car_id !== updatedReq.car_id) {
                            if (updatedReq.client_id || updatedReq.car_id) {
                                await refreshEntitiesForRequestsRef.current([updatedReq]);
                            }
                        }
                        const isCurrentlyInRequests = requestsRef.current.some(r => r.id === updatedReq.id);
                        setRequests(prev => {
                            const exists = prev.some(r => r.id === updatedReq.id);
                            if (exists) {
                                return prev.map(r => r.id === updatedReq.id ? { ...r, ...updatedReq } : r);
                            } else {
                                const { shiftStartIso, shiftEndIso } = getCurrentShiftRange();
                                if (updatedReq.created_at >= shiftStartIso && updatedReq.created_at < shiftEndIso) {
                                    return [updatedReq, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                                }
                                return prev;
                            }
                        });
                        setSearchedRequests(prev => prev ? prev.map(r => r.id === updatedReq.id ? { ...r, ...updatedReq } : r) : null);
                        if (isCurrentlyInRequests) {
                            triggerHighlight(updatedReq.id);
                        }
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old.id;
                        localStorage.setItem('lastSyncTimestamp', Date.now().toString());
                        setRequests(prev => prev.filter(r => r.id !== deletedId));
                        setSearchedRequests(prev => prev ? prev.filter(r => r.id !== deletedId) : null);
                        setLastRemoteDeleteId(deletedId);
                        setTimeout(() => setLastRemoteDeleteId(null), 1000);
                    }
                }
            )
            .on('postgres_changes', { event: '*', schema: 'public', table: 'clients' },
                (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newClient = payload.new as Client;
                        setLastUpdatedClient(newClient);
                        setClients(prev => {
                            if (prev.some(c => c.id === newClient.id)) return prev;
                            return [newClient, ...prev];
                        });
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedClient = payload.new as Client;
                        setLastUpdatedClient(updatedClient);
                        setClients(prev => prev.map(c => c.id === updatedClient.id ? { ...c, ...updatedClient } : c));
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old.id;
                        setClients(prev => prev.filter(c => c.id !== deletedId));
                    }
                }
            )
            .on('postgres_changes', { event: '*', schema: 'public', table: 'cars' },
                (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newCar = payload.new as Car;
                        setLastUpdatedCar(newCar);
                        setCars(prev => {
                            if (prev.some(c => c.id === newCar.id)) return prev;
                            return [newCar, ...prev];
                        });
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedCar = payload.new as Car;
                        setLastUpdatedCar(updatedCar);
                        setCars(prev => prev.map(c => c.id === updatedCar.id ? { ...c, ...updatedCar } : c));
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old.id;
                        setCars(prev => prev.filter(c => c.id !== deletedId));
                    }
                }
            )
            .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' },
                (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newRes = payload.new as Reservation;
                        setReservations(prev => {
                            if (prev.some(r => r.id === newRes.id)) return prev;
                            return [newRes, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                        });
                        if (authUserRef.current) {
                            addNotification({
                                title: 'حجز جديد',
                                message: `تم استلام حجز جديد للعميل: ${newRes.client_name}`,
                                type: 'info'
                            });
                        }
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedRes = payload.new as Reservation;
                        setReservations(prev => prev.map(r => r.id === updatedRes.id ? { ...r, ...updatedRes } : r));
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old.id;
                        setReservations(prev => prev.filter(r => r.id !== deletedId));
                    }
                }
            )
            .on('postgres_changes', { event: '*', schema: 'public', table: 'pending_requests' },
                (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newPending = payload.new as PendingRequest;
                        if (!newPending || !newPending.id) return;
                        setPendingRequests(prev => {
                            if (prev.some(p => p.id === newPending.id)) return prev;
                            return [newPending, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                        });
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedPending = payload.new as PendingRequest;
                        if (!updatedPending || !updatedPending.id) return;
                        setPendingRequests(prev => prev.map(p => p.id === updatedPending.id ? { ...p, ...updatedPending } : p));
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old?.id;
                        if (deletedId) setPendingRequests(prev => prev.filter(p => p.id !== deletedId));
                    }
                }
            )
            .on('broadcast', { event: 'pending_change' },
                (e) => {
                    const { action, record, id } = e.payload || {};
                    if (action === 'INSERT' && record) {
                        setPendingRequests(prev => {
                            if (prev.some(p => p.id === record.id)) return prev;
                            return [record, ...prev].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                        });
                    } else if (action === 'UPDATE' && record) {
                        setPendingRequests(prev => prev.map(p => p.id === record.id ? { ...p, ...record } : p));
                    } else if (action === 'DELETE' && id) {
                        setPendingRequests(prev => prev.filter(p => p.id !== id));
                    }
                }
            )
            .on('postgres_changes', { event: '*', schema: 'public', table: 'inspection_types' },
                (payload) => {
                    if (payload.eventType === 'INSERT') {
                        const newType = payload.new as InspectionType;
                        setInspectionTypes(prev => {
                            if (prev.some(t => t.id === newType.id)) return prev;
                            return [...prev, newType];
                        });
                    } else if (payload.eventType === 'UPDATE') {
                        const updatedType = payload.new as InspectionType;
                        setInspectionTypes(prev => prev.map(t => t.id === updatedType.id ? { ...t, ...updatedType } : t));
                    } else if (payload.eventType === 'DELETE') {
                        const deletedId = payload.old.id;
                        setInspectionTypes(prev => prev.filter(t => t.id !== deletedId));
                    }
                }
            )
            .on('presence', { event: 'sync' }, () => {
                const newState = channel.presenceState();
                const onlineIds = new Set<string>();
                const staffMap: Record<string, any> = {};

                Object.keys(newState).forEach(key => {
                    const presences = newState[key] as any[];
                    presences.forEach(presence => {
                        if (presence.userId) {
                            onlineIds.add(presence.userId);
                            staffMap[presence.userId] = presence;
                        }
                    });
                });

                setOnlineEmployeeIds(new Set(onlineIds));
                setOnlineStaffMap(staffMap);
            })
            .on('presence', { event: 'join' }, ({ key, newPresences }) => {
                // Optional: handle join alerts
            })
            .on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
                // Optional: handle leave
            })
            .subscribe((status, err) => {
                if (status === 'SUBSCRIBED') {
                    setRealtimeStatus('connected');
                    if (authUserRef.current) {
                        channel.track({
                            userId: authUserRef.current.id,
                            name: authUserRef.current.name,
                            role: authUserRef.current.role,
                            online_at: new Date().toISOString()
                        });
                    }
                } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                    setRealtimeStatus('disconnected');
                    if (reconnectTimeoutRef.current) {
                        clearTimeout(reconnectTimeoutRef.current);
                    }
                    reconnectTimeoutRef.current = window.setTimeout(() => {
                        setupRealtimeSubscription();
                    }, 5000);
                }
            });
        channelRef.current = channel;

        const notifChannel = supabase.channel('public:notifications')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' },
                (payload) => {
                    const newNotif = payload.new as any;
                    if (!newNotif.user_id || (authUser && newNotif.user_id === authUser.id)) {
                        const appNotif: AppNotification = newNotif as AppNotification;
                        setAppNotifications(prev => [appNotif, ...prev]);
                    }
                }
            )
            .subscribe();
        notificationsChannelRef.current = notifChannel;

        const msgChannel = supabase.channel('public:internal_messages')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'internal_messages' },
                (payload) => {
                    const newMessage = payload.new as InternalMessage;
                    if (authUser && newMessage.receiver_id === authUser.id) {
                        setUnreadMessagesCount(prev => prev + 1);
                        addNotification({ title: 'رسالة جديدة', message: `لديك رسالة جديدة من ${newMessage.sender_name} `, type: 'info' });
                    }
                }
            )
            .subscribe();
        messagesChannelRef.current = msgChannel;

    }, [addNotification, authUser, triggerHighlight, setAppNotifications, setUnreadMessagesCount, setRequests, setPendingRequests, setSearchedRequests, setIncomingRequest, setLastRemoteDeleteId, setLastUpdatedRequest, setLastUpdatedClient, setLastUpdatedCar]);

    const retryConnection = useCallback(async () => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
        }

        // 1. Force explicit disconnection to clear any stale socket states
        try {
            await supabase.realtime.disconnect();
        } catch (e) {
            console.warn("Realtime disconnect error:", e);
        }

        // 2. Remove all registered channels to prevent 'Channel already exists' conflicts
        try {
            await supabase.removeAllChannels();
        } catch (e) {
            console.warn("Remove all channels error:", e);
        }
        
        channelRef.current = null;
        notificationsChannelRef.current = null;
        messagesChannelRef.current = null;

        // 3. Re-verify Auth state and refresh Auth Token manually for the Realtime engine
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.access_token) {
                await supabase.realtime.setAuth(session.access_token);
            }
        } catch (e) {
            console.warn("Realtime setAuth refresh error:", e);
        }

        // 4. Start subscription from scratch
        setupRealtimeSubscription();
    }, [setupRealtimeSubscription]);

    const refreshSessionAndReload = useCallback(async (isSilent: boolean = false) => {
        setIsRefreshing(true);
        try {
            // 1. Attempt to refresh the session token - this fixes 'expired token' errors in console
            let sessionResponse: any = await supabase.auth.refreshSession();

            // 2. If direct refresh fails, try a silent session recovery
            if (sessionResponse.error) {
                console.warn("Soft session refresh failed, attempting fallback recovery...", sessionResponse.error);
                sessionResponse = await supabase.auth.getSession();
                if (sessionResponse.error) throw sessionResponse.error;
            }

            if (sessionResponse.data?.session) {
                // 3. Perform Deep Reset of the Realtime Connection
                await retryConnection();

                // 4. Re-fetch only changes to ensure UI is in sync efficiently
                await syncDeltas();

                // 5. Update activity timestamp
                localStorage.setItem('lastActiveTime', Date.now().toString());

                // 6. Clear error states and notify user
                setIsSessionError(false);
                if (!isSilent) {
                    addNotification({ 
                        title: 'تم استعادة الاتصال', 
                        message: 'تم تحديث مفاتيح الأمان وإعادة ربط القنوات بنجاح.', 
                        type: 'success' 
                    });
                }
            } else {
                // No session means the user's refresh token is completely dead
                logout();
            }
        } catch (e) {
            console.error("Critical connection recovery failed:", e);
            if (!isSilent) {
                addNotification({ 
                    title: 'فشل التحديث', 
                    message: 'يرجى التأكد من اتصال الإنترنت أو تسجيل الدخول مرة أخرى.', 
                    type: 'error' 
                });
            }
        } finally {
            setIsRefreshing(false);
        }
    }, [retryConnection, fetchRequests, logout, addNotification]);

    // --- MAIN INITIALIZATION & RECOVERY ---
    useEffect(() => {
        let mounted = true;

        // Safety timeout in case initialization hangs
        const timeoutId = setTimeout(() => {
            if (mounted && isLoading) {
                console.warn("Initialization timed out. Forcing UI load if cached user exists.");
                if (!authUser) setIsSessionError(true);
                setIsLoading(false);
            }
        }, 8000);

        const initializeApp = async () => {
            try {
                // 1. Initial Local Data Setup (Settings)
                const { data: settingsDataRaw, error: fetchSettingsError } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle();
                
                // Only proceed with updating global state if we actually fetched something or if it's the first time
                if (!fetchSettingsError && settingsDataRaw?.settings_data) {
                    const fetchedSettingsData = (settingsDataRaw.settings_data || {}) as Record<string, any>;
                    const finalGlobalSettings = {
                        ...mockSettings, ...fetchedSettingsData,
                        plateCharacters: fetchedSettingsData?.plateCharacters || mockSettings.plateCharacters,
                        platePreviewSettings: { ...mockSettings.platePreviewSettings, ...(fetchedSettingsData?.platePreviewSettings || {}) },
                        reportSettings: { ...mockSettings.reportSettings, ...(fetchedSettingsData?.reportSettings || {}) },
                    };

                    if (mounted) {
                        setGlobalSettings(finalGlobalSettings);

                        // Check LocalStorage for setup completion flag
                        const localSetupComplete = localStorage.getItem('app_setup_complete') === 'true';
                        const dbSetupComplete = !!finalGlobalSettings.setupCompleted;
                        const isComplete = dbSetupComplete || localSetupComplete;

                        setIsSetupComplete(isComplete);
                        setSettings(finalGlobalSettings);

                        // Cache branding for immediate load next time - ONLY if we have valid data
                        if (finalGlobalSettings.appName || finalGlobalSettings.logoUrl) {
                            localStorage.setItem('app_branding_cache', JSON.stringify({
                                appName: finalGlobalSettings.appName,
                                logoUrl: finalGlobalSettings.logoUrl
                            }));
                        }
                        setIsSettingsLoaded(true);

                        // Sync to localStorage if DB confirms it
                        if (dbSetupComplete && !localSetupComplete) {
                            localStorage.setItem('app_setup_complete', 'true');
                        }
                    }
                } else if (fetchSettingsError) {
                    console.warn("Could not fetch remote settings, keeping current/cached state.", fetchSettingsError);
                    // If we can't reach settings, we still want the UI to load using what's in useThemeScope's initial state
                    if (mounted) setIsSettingsLoaded(true);
                } else {
                    // No data found at all (fresh install)
                    if (mounted) setIsSettingsLoaded(true);
                }

                // 2. Background Session Verification
                // If we have a cached user (authUser is set), we don't wait for this to render.
                const { data: { session }, error: sessionError } = await supabase.auth.getSession();

                if (sessionError || !session) {
                    if (authUser && mounted) {
                        console.warn("Cached user exists but session invalid. Logging out.");
                        // Invalid session but we had a cache -> clear it and force login
                        setAuthUser(null);
                        localStorage.removeItem('cached_authUser');
                    }
                    if (mounted) setIsLoading(false);
                    return;
                }

                if (session?.user) {
                    // Fetch fresh profile
                    const { data: employeeProfile, error: profileError } = await supabase
                        .from('employees')
                        .select('*')
                        .eq('id', session.user.id)
                        .single();

                    if (profileError) {
                        if (profileError.code === 'PGRST116') { // User deleted
                            await supabase.auth.signOut();
                            if (mounted) {
                                setAuthUser(null);
                                localStorage.removeItem('cached_authUser');
                            }
                        } else {
                            // Transient error? Keep cached user if possible, else show error
                            console.error("Profile fetch error:", profileError);
                            if (!authUser && mounted) setIsSessionError(true);
                        }
                    } else if (mounted) {
                        // Success: Update state and cache
                        setAuthUser(employeeProfile);
                        localStorage.setItem('cached_authUser', JSON.stringify(employeeProfile));
                        localStorage.setItem('lastActiveTime', Date.now().toString());

                        const shiftDate = new Date(Date.now() - 4 * 3600 * 1000).toLocaleDateString('en-CA');
                        if (localStorage.getItem('loginDate') !== shiftDate) {
                            localStorage.setItem('loginDate', shiftDate);
                        }
                    }
                }
            } catch (error) {
                console.error("Init Error:", error);
                if (!authUser && mounted) setIsSessionError(true);
            } finally {
                if (mounted) {
                    clearTimeout(timeoutId);
                    setIsLoading(false);
                }
            }
        };

        initializeApp();

        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            if (!mounted) return;
            if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
                if (session) {
                    // Check if profile needs update
                    if (!authUserRef.current || authUserRef.current.id !== session.user.id) {
                        const { data: employeeProfile } = await supabase.from('employees').select('*').eq('id', session.user.id).single();
                        if (employeeProfile) {
                            setAuthUser(employeeProfile);
                            localStorage.setItem('cached_authUser', JSON.stringify(employeeProfile));
                        }
                    }
                    localStorage.setItem('lastActiveTime', Date.now().toString());
                    setIsLoading(false);
                    setIsSessionError(false);
                }
            } else if (event === 'SIGNED_OUT') {
                setAuthUser(null);
                localStorage.removeItem('cached_authUser');
                setIsLoading(false);
            }
        });

        return () => {
            mounted = false;
            clearTimeout(timeoutId);
            subscription?.unsubscribe();
        };
    }, []);

    // Session Inactivity Check
    useEffect(() => {
        if (!authUser) return;
        const checkInactivity = () => {
            const lastActive = localStorage.getItem('lastActiveTime');
            const params = new URLSearchParams(window.location.search);
            const hasInitialPage = params.has('page') || params.has('search');

            if (lastActive && !hasInitialPage) {
                const diff = Date.now() - parseInt(lastActive, 10);
                if (diff > INACTIVITY_LIMIT_MS) {
                    setHistory(['dashboard']);
                    window.sessionStorage.setItem('pageHistory', JSON.stringify(['dashboard']));
                    localStorage.setItem('lastActiveTime', Date.now().toString());
                }
            } else {
                localStorage.setItem('lastActiveTime', Date.now().toString());
            }
        };
        checkInactivity();
        const checkMidnight = () => {
            // Only apply auto-logout at 4 AM for desktop devices
            const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 1024;
            if (isMobile) return;

            const storedShiftDate = localStorage.getItem('loginDate');
            const currentShiftDate = new Date(Date.now() - 4 * 3600 * 1000).toLocaleDateString('en-CA');

            // If the shift date has changed (i.e. we crossed the 4:00 AM boundary)
            if (storedShiftDate && storedShiftDate !== currentShiftDate && authUserRef.current) {
                logout();
                addNotification({
                    title: 'وردية جديدة',
                    message: 'تم تسجيل الخروج التلقائي لبداية يوم عمل جديد (4 فجراً). يرجى تسجيل الدخول من جديد.',
                    type: 'info'
                });
            }
        };
        checkMidnight();
        const interval = setInterval(checkMidnight, 60000);
        return () => clearInterval(interval);
    }, [authUser, logout, setHistory, addNotification]);

    // Data Load Effect
    useEffect(() => {
        if (authUser) {
            // If requests are empty, trigger data fetch.
            // Note: Since we might have authUser from cache immediately, this might fire fast.
            // Ideally, we could split this into 'critical' vs 'heavy' data, but for now
            // standard fetch is okay as it runs in background and UI is unblocked.
            if (requests.length === 0) {
                // Don't set global isLoading to true here, as we want to show the dashboard shell.
                // We use isRefreshing internally.
                fetchRequests();
            }
            setupRealtimeSubscription();
        } else {
            // Cleanup
            setRequests([]); setClients([]); setCars([]); setCarMakes([]); setCarModels([]); setExpenses([]); setAppNotifications([]); setTechnicians([]); setReservations([]);
            const cleanup = async () => {
                if (reconnectTimeoutRef.current) {
                    clearTimeout(reconnectTimeoutRef.current);
                    reconnectTimeoutRef.current = null;
                }
                if (channelRef.current) await supabase.removeChannel(channelRef.current);
                if (notificationsChannelRef.current) await supabase.removeChannel(notificationsChannelRef.current);
                if (messagesChannelRef.current) await supabase.removeChannel(messagesChannelRef.current);
                channelRef.current = null;
                notificationsChannelRef.current = null;
                messagesChannelRef.current = null;
            };
            cleanup();
            setRealtimeStatus('disconnected');
        }
    }, [authUser, fetchRequests, setupRealtimeSubscription, setRequests, setClients, setCars, setCarMakes, setCarModels, setExpenses, setAppNotifications, setTechnicians, setReservations]);

    // Network Status & Real Internet Probe
    const isOnlineRef = useRef(navigator.onLine);
    const consecutiveFailuresRef = useRef(0);
    const isProbingRef = useRef(false);

    const checkRealInternetConnection = useCallback(async (): Promise<boolean> => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            return false;
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3500);

        try {
            await fetch(`https://www.google.com/favicon.ico?_t=${Date.now()}`, {
                method: 'HEAD',
                mode: 'no-cors',
                cache: 'no-store',
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            return true;
        } catch {
            clearTimeout(timeoutId);
            try {
                const fbController = new AbortController();
                const fbTimeout = setTimeout(() => fbController.abort(), 2500);
                await fetch(`https://1.1.1.1/cdn-cgi/trace?_t=${Date.now()}`, {
                    method: 'HEAD',
                    mode: 'no-cors',
                    cache: 'no-store',
                    signal: fbController.signal
                });
                clearTimeout(fbTimeout);
                return true;
            } catch {
                return false;
            }
        }
    }, []);

    const verifyAndSyncInternetStatus = useCallback(async (isForced: boolean = false, isSilent: boolean = true) => {
        if (isProbingRef.current) return;
        isProbingRef.current = true;

        try {
            const hasRealInternet = await checkRealInternetConnection();

            if (hasRealInternet) {
                consecutiveFailuresRef.current = 0;
                const wasOffline = !isOnlineRef.current;
                if (wasOffline || isForced) {
                    isOnlineRef.current = true;
                    setIsOnline(true);
                    
                    if (!isSilent && wasOffline) {
                        addNotification({
                            title: 'تم استعادة الاتصال بالإنترنت',
                            message: 'الإنترنت متصل الآن.',
                            type: 'success'
                        });
                    }

                    if (authUserRef.current) {
                        supabase.auth.startAutoRefresh();
                        if (realtimeStatusRef.current === 'disconnected') {
                            retryConnection();
                        }
                    }
                }
            } else {
                consecutiveFailuresRef.current += 1;
                // Require at least 3 consecutive failed probes AND navigator.onLine being false before flagging offline
                if (consecutiveFailuresRef.current >= 3 && !navigator.onLine) {
                    if (isOnlineRef.current) {
                        isOnlineRef.current = false;
                        setIsOnline(false);
                        setRealtimeStatus('disconnected');
                        if (!isSilent) {
                            addNotification({
                                title: 'فقد الاتصال بالإنترنت',
                                message: 'تعذر الاتصال بالشبكة الخارجية، أنت تعمل الآن في وضع عدم الاتصال.',
                                type: 'warning'
                            });
                        }
                    }
                }
            }
        } finally {
            isProbingRef.current = false;
        }
    }, [checkRealInternetConnection, addNotification, retryConnection]);

    const lastVisibilityHandledAtRef = useRef<number>(0);
    const isHandlingVisibilityRef = useRef<boolean>(false);

    // Network Status & Reconnection Effect
    useEffect(() => {
        const handleVisibilityChange = async () => {
            if (document.visibilityState !== 'visible') return;
            const now = Date.now();
            if (isHandlingVisibilityRef.current || now - lastVisibilityHandledAtRef.current < 2500) {
                return;
            }
            isHandlingVisibilityRef.current = true;
            lastVisibilityHandledAtRef.current = now;

            try {
                const { data: { session }, error } = await supabase.auth.getSession();
                if ((error || !session) && authUserRef.current) {
                    // Try refresh
                    const { error: refreshError } = await supabase.auth.refreshSession();
                    if (refreshError) console.warn("Session refresh failed on visibility change.");
                } else if (session && authUserRef.current && authUserRef.current.id !== session.user.id) {
                    window.location.reload();
                }

                supabase.auth.startAutoRefresh();

                if (authUserRef.current) {
                    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
                    
                    if (isMobile) {
                        // On Mobile, always force a proactive reconnect because the OS often 
                        // freezes or kills the socket silently when the screen is off or app is backgrounded.
                        await retryConnection();
                        await syncDeltas();
                        
                        // Silent background probe on mobile after returning from sleep
                        verifyAndSyncInternetStatus(false, true);
                    } else {
                        // On Desktop, do NOT trigger any database queries (syncDeltas) on tab change/focus.
                        // Realtime websocket handles all live updates seamlessly with zero unnecessary egress.
                        if (realtimeStatusRef.current === 'disconnected') {
                            await retryConnection();
                        }
                    }
                }
            } finally {
                isHandlingVisibilityRef.current = false;
            }
        };

        const handleOnline = () => {
            verifyAndSyncInternetStatus(true, true);
        };

        const handleOffline = () => {
            isOnlineRef.current = false;
            setIsOnline(false);
            setRealtimeStatus('disconnected');
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('focus', handleVisibilityChange);
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        // Active background probe every 30 seconds
        const probeInterval = setInterval(() => {
            verifyAndSyncInternetStatus(false, true);
        }, 30000);

        // Initial background probe on mount (silent)
        verifyAndSyncInternetStatus(false, true);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('focus', handleVisibilityChange);
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            clearInterval(probeInterval);
        };
    }, [verifyAndSyncInternetStatus, retryConnection, syncDeltas]);

    const [autoHealRetries, setAutoHealRetries] = useState(0);

    // --- AUTO-HEALING EFFECT ---
    // Automatically attempts to refresh the connection when it goes into 'disconnected' state
    useEffect(() => {
        if (realtimeStatus === 'disconnected' && isOnline && authUser && !isRefreshing) {
            if (autoHealRetries < 3) {
                console.log(`Auto-healing attempt ${autoHealRetries + 1}/3 starting in 3s...`);
                const timer = setTimeout(() => {
                    setAutoHealRetries(prev => prev + 1);
                    refreshSessionAndReload(true);
                }, 3000);
                return () => clearTimeout(timer);
            } else {
                console.warn("Auto-healing reached max retries. Manual intervention required.");
            }
        } else if (realtimeStatus === 'connected') {
            // Reset retries once connected successfully
            setAutoHealRetries(0);
        }
    }, [realtimeStatus, isOnline, authUser, isRefreshing, autoHealRetries, refreshSessionAndReload]);

    const startSetupProcess = useCallback(() => setIsSetupComplete(false), []);

    const fetchAndUpdateSingleRequest = useCallback(async (requestId: string): Promise<InspectionRequest | null> => {
        const { data: req, error } = await supabase.from('inspection_requests').select('*').eq('id', requestId).single();
        if (error && !req) {
            setRequests(prev => prev.filter(r => r.id !== requestId));
            return null;
        }
        if (req) {
            setRequests(prev => {
                const exists = prev.some(r => r.id === requestId);
                return exists ? prev.map(r => r.id === requestId ? { ...r, ...req } : r) : [req, ...prev];
            });
            await ensureEntitiesLoaded([req]);
            return req as InspectionRequest;
        }
        return null;
    }, [ensureEntitiesLoaded, setRequests]);

    const fetchRequestTabContent = useCallback(async (requestId: string, group: 'general' | 'categories' | 'gallery') => {
        let columns = '';
        if (group === 'general') columns = 'general_notes,activity_log';
        else if (group === 'categories') columns = 'category_notes,structured_findings,voice_memos,activity_log';
        else if (group === 'gallery') columns = 'general_notes,category_notes,attached_files';
        if (!columns) return;
        const { data, error } = await supabase.from('inspection_requests').select(columns).eq('id', requestId).single();
        if (!error && data) {
            setRequests(prev => prev.map(r => r.id === requestId ? { ...r, ...(data as Partial<InspectionRequest>) } : r));
        }
    }, [setRequests]);

    const fetchFullRequestForSave = useCallback(async (requestId: string): Promise<InspectionRequest | null> => {
        const { data, error } = await supabase.from('inspection_requests').select('*').eq('id', requestId).single();
        if (error || !data) return null;
        return data;
    }, []);

    const loadMoreRequests = useCallback(async () => {
        if (isLoadingMore || !hasMoreRequests) return;
        setIsLoadingMore(true);
        const { data: nextBatch, error } = await supabase.from('inspection_requests')
            .select(LIGHTWEIGHT_REQUEST_COLUMNS)
            .order('created_at', { ascending: false })
            .range(requestsOffset, requestsOffset + REQUESTS_PAGE_SIZE - 1);
        if (!error && nextBatch) {
            await ensureEntitiesLoaded(nextBatch);
            setRequests(prev => [...prev, ...nextBatch]);
            setRequestsOffset(prev => prev + nextBatch.length);
            setHasMoreRequests(nextBatch.length === REQUESTS_PAGE_SIZE);
        } else {
            setHasMoreRequests(false);
        }
        setIsLoadingMore(false);
    }, [isLoadingMore, hasMoreRequests, requestsOffset, ensureEntitiesLoaded, setRequests, setRequestsOffset, setHasMoreRequests, setIsLoadingMore]);

    const clearSearchedRequests = useCallback(() => setSearchedRequests(null), [setSearchedRequests]);

    const searchRequestByNumber = useCallback(async (queryRaw: string | number, exactOnly: boolean = false) => {
        // Normalize numerals to English immediately
        const query = arabicToEnglishNumerals(String(queryRaw).trim());

        if (!query) {
            clearSearchedRequests();
            return;
        }

        setIsRefreshing(true);

        const cleanQuery = query.replace(/\s/g, '');
        const isTenDigits = /^\d{10}$/.test(cleanQuery) || /^05\d{8}$/.test(cleanQuery);
        const isFourDigits = /^\d{4}$/.test(cleanQuery) || /^\d{1,4}$/.test(cleanQuery);
        const isNumericQuery = /^\d+$/.test(cleanQuery);
        const searchTokens = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);
        const yearTokens = searchTokens.filter(t => /^(19|20)\d{2}$/.test(t));
        const textTokens = searchTokens.filter(t => !/^(19|20)\d{2}$/.test(t));
        // A model and year query must have at least one text token (like كامري) and one year token (like 2012)
        // Also it must not be just a single number
        const isModelAndYear = yearTokens.length > 0 && textTokens.length > 0;

        // --- STEP 0: LOCAL SEARCH (FOR SPEED) ---
        let localResults: InspectionRequest[] = [];

        if (exactOnly) {
            // STRICT ORDER ID SEARCH
            if (isNumericQuery) {
                const queryNum = Number(query);
                localResults = requests.filter(r => r.request_number === queryNum);
            } else {
                setSearchedRequests([]);
                setIsRefreshing(false);
                return;
            }
        } else {
            // SMART COMPREHENSIVE SEARCH
            const lowerQuery = query.toLowerCase();

            localResults = requests.filter(r => {
                const client = clients.find(c => c.id === r.client_id);
                const car = cars.find(c => c.id === r.car_id);
                const make = carMakes.find(m => m.id === car?.make_id);
                const model = carModels.find(m => m.id === car?.model_id);

                if (isTenDigits) {
                    return client?.phone?.includes(cleanQuery);
                }

                if (isNumericQuery && cleanQuery.length <= 4 && !isModelAndYear) {
                    const isOrder = r.request_number === Number(cleanQuery);
                    const plateNormalized = car?.plate_number?.replace(/\s/g, '').toLowerCase() || '';
                    const plateEnNormalized = car?.plate_number_en?.replace(/\s/g, '').toLowerCase() || '';
                    const isPlate = plateNormalized.includes(cleanQuery) || plateEnNormalized.includes(cleanQuery);
                    return isOrder || isPlate;
                }

                if (isModelAndYear) {
                    const searchableText = `${make?.name_ar} ${make?.name_en} ${model?.name_ar} ${model?.name_en}`.toLowerCase();
                    const textMatches = textTokens.every(t => searchableText.includes(t));
                    const yearMatches = yearTokens.includes(String(car?.year));
                    return textMatches && yearMatches;
                }

                // Fallback for general mixed text:
                const plateNormalized = car?.plate_number?.replace(/\s/g, '').toLowerCase();
                const plateEnNormalized = car?.plate_number_en?.replace(/\s/g, '').toLowerCase();
                if (plateNormalized && plateNormalized.includes(cleanQuery.toLowerCase())) return true;
                if (plateEnNormalized && plateEnNormalized.includes(cleanQuery.toLowerCase())) return true;

                const searchableBlock = [
                    r.request_number,
                    client?.name,
                    client?.phone,
                    car?.vin,
                    car?.year,
                    make?.name_ar,
                    make?.name_en,
                    model?.name_ar,
                    model?.name_en
                ].filter(Boolean).join(' ').toLowerCase();

                return searchTokens.every(token => searchableBlock.includes(token));
            });
        }

        // Show local results immediately if found
        if (localResults.length > 0) {
            setSearchedRequests([...localResults]); // Ensure a new array reference
        }

        try {
            let requestsByNumber: InspectionRequest[] = [];

            // 1. Order ID Search
            if ((exactOnly && isNumericQuery) || (!exactOnly && isNumericQuery && cleanQuery.length <= 8 && !isTenDigits)) {
                const { data, error } = await supabase
                    .from('inspection_requests')
                    .select(LIGHTWEIGHT_REQUEST_COLUMNS)
                    .eq('request_number', Number(cleanQuery))
                    .order('created_at', { ascending: false });

                if (!error && data) {
                    requestsByNumber = data;
                }

                if (exactOnly) {
                    const merged = [...requestsByNumber];
                    localResults.forEach(lr => {
                        if (lr.request_number === Number(cleanQuery) && !merged.some(m => m.id === lr.id)) {
                            merged.push(lr);
                        }
                    });
                    setSearchedRequests(merged);
                    await ensureEntitiesLoaded(merged);
                    setIsRefreshing(false);
                    return;
                }
            }

            // 2. Search Clients by Phone (if numeric) or Name
            let clientIds: string[] = [];

            // Only search clients if it's not strictly a plate search (4 digits) and not a model+year search
            const shouldSearchClients = !isModelAndYear && !(isNumericQuery && cleanQuery.length <= 4);

            if (shouldSearchClients) {
                if (isTenDigits || (isNumericQuery && cleanQuery.length >= 6)) {
                    // Search by Phone specifically
                    const { data: foundClients } = await supabase
                        .from('clients')
                        .select('id')
                        .ilike('phone', `%${cleanQuery}%`)
                        .limit(50);
                    clientIds = foundClients?.map(c => c.id) || [];
                } else if (!isNumericQuery) {
                    // Search by Name or Phone
                    let clientQuery = supabase.from('clients').select('id');
                    const significantTokens = searchTokens.filter(t => t.length >= 2);
                    const clientOrConditions: string[] = [];

                    if (significantTokens.length > 0) {
                        significantTokens.forEach(token => {
                            clientOrConditions.push(`name.ilike.%${token}%`);
                            clientOrConditions.push(`phone.ilike.%${token}%`);
                        });
                    } else if (searchTokens.length > 0) {
                        clientOrConditions.push(`name.ilike.%${query}%`);
                        clientOrConditions.push(`phone.ilike.%${query}%`);
                    }

                    if (clientOrConditions.length > 0) {
                        clientQuery = clientQuery.or(clientOrConditions.join(','));
                        const { data: foundClients } = await clientQuery.limit(50);
                        clientIds = foundClients?.map(c => c.id) || [];
                    }
                }
            }

            // 3. Search Cars (Plate, VIN, Year)
            let carIds: string[] = [];

            if (!isTenDigits && !isModelAndYear) {
                const variations = new Set<string>();
                variations.add(query.trim());
                variations.add(cleanQuery);

                const letters = query.replace(/[0-9\s]/g, '');
                const numbers = query.replace(/[^0-9]/g, '');

                if (letters && numbers) {
                    variations.add(`${letters}${numbers}`);
                    variations.add(`${letters} ${numbers}`);
                    variations.add(`${numbers}${letters}`);
                    variations.add(`${numbers} ${letters}`);

                    if (letters.length === 3 && numbers.length > 0) {
                        const spacedLetters = letters.split('').join(' ');
                        variations.add(`${spacedLetters} ${numbers}`);
                        variations.add(`${spacedLetters}${numbers}`);
                    }
                }

                const uniqueVariations = Array.from(variations).filter(v => v.length > 1);
                const orConditions: string[] = [];

                if (uniqueVariations.length > 0) {
                    uniqueVariations.forEach(v => {
                        orConditions.push(`plate_number.ilike.%${v}%`);
                        orConditions.push(`plate_number_en.ilike.%${v}%`);
                    });
                }

                if (cleanQuery.length > 4 && !isNumericQuery) {
                    orConditions.push(`vin.ilike.%${cleanQuery}%`);
                }

                if (!isModelAndYear && yearTokens.length > 0) {
                    yearTokens.forEach(year => {
                        orConditions.push(`year.eq.${year}`);
                    });
                }

                if (orConditions.length > 0) {
                    const { data: carsByPlate } = await supabase
                        .from('cars')
                        .select('id')
                        .or(orConditions.join(','))
                        .limit(50);
                    carIds = carsByPlate?.map(c => c.id) || [];
                }
            }

            // 4. Search Makes/Models
            if (!isNumericQuery || isModelAndYear) {
                // Search makes
                const makeOrConditions = textTokens.flatMap(token => [
                    `name_ar.ilike.%${token}%`,
                    `name_en.ilike.%${token}%`
                ]);

                let makesQuery = supabase.from('car_makes').select('id');
                if (makeOrConditions.length > 0) {
                    makesQuery = makesQuery.or(makeOrConditions.join(','));
                }
                const { data: makes } = await makesQuery;
                const makeIds = makes?.map(m => m.id) || [];

                // Search models
                const modelOrConditions = textTokens.flatMap(token => [
                    `name_ar.ilike.%${token}%`,
                    `name_en.ilike.%${token}%`
                ]);

                let modelsQuery = supabase.from('car_models').select('id');
                if (modelOrConditions.length > 0) {
                    modelsQuery = modelsQuery.or(modelOrConditions.join(','));
                }
                const { data: models } = await modelsQuery;
                const modelIds = models?.map(m => m.id) || [];

                if (makeIds.length > 0 || modelIds.length > 0 || yearTokens.length > 0) {
                    let carQuery = supabase.from('cars').select('id');
                    let makeModelOrConditions: string[] = [];

                    if (makeIds.length > 0) makeModelOrConditions.push(`make_id.in.(${makeIds.join(',')})`);
                    if (modelIds.length > 0) makeModelOrConditions.push(`model_id.in.(${modelIds.join(',')})`);

                    if (makeModelOrConditions.length > 0 && yearTokens.length > 0) {
                        // (Make OR Model) AND Year
                        const yearConditions = yearTokens.map(y => `year.eq.${y}`).join(',');
                        carQuery = carQuery.or(makeModelOrConditions.join(',')).or(yearConditions);
                    } else if (makeModelOrConditions.length > 0) {
                        carQuery = carQuery.or(makeModelOrConditions.join(','));
                    } else if (yearTokens.length > 0) {
                        const yearConditions = yearTokens.map(y => `year.eq.${y}`).join(',');
                        carQuery = carQuery.or(yearConditions);
                    }

                    const { data: carsByMakeModel } = await carQuery.limit(100);
                    const newCarIds = carsByMakeModel?.map(c => c.id) || [];
                    carIds = [...new Set([...carIds, ...newCarIds])];
                }
            }

            // 5. Combine Results
            let finalRequests: InspectionRequest[] = [...requestsByNumber];
            let requestOrConditions: string[] = [];

            if (carIds.length > 0) requestOrConditions.push(`car_id.in.(${carIds.join(',')})`);
            if (clientIds.length > 0) requestOrConditions.push(`client_id.in.(${clientIds.join(',')})`);

            if (requestOrConditions.length > 0) {
                const { data: relatedRequests, error: reqError } = await supabase
                    .from('inspection_requests')
                    .select(LIGHTWEIGHT_REQUEST_COLUMNS)
                    .or(requestOrConditions.join(','))
                    .order('created_at', { ascending: false })
                    .limit(50);

                if (!reqError && relatedRequests) {
                    const existingIds = new Set(finalRequests.map(r => r.id));
                    relatedRequests.forEach(req => {
                        if (!existingIds.has(req.id)) {
                            finalRequests.push(req);
                            existingIds.add(req.id);
                        }
                    });
                }
            }

            // Also merge with local results to ensure completeness
            const existingIds = new Set(finalRequests.map(r => r.id));
            localResults.forEach(lr => {
                if (!existingIds.has(lr.id)) {
                    finalRequests.push(lr);
                    existingIds.add(lr.id);
                }
            });

            if (finalRequests.length > 0) {
                // Sort combined results by date
                finalRequests.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                await ensureEntitiesLoaded(finalRequests);
                setSearchedRequests(finalRequests);
            } else {
                setSearchedRequests([]);
            }

        } catch (e) {
            console.error("Search error:", e);
            setSearchedRequests([]);
        } finally {
            setIsRefreshing(false);
        }
    }, [requests, clients, cars, carMakes, carModels, ensureEntitiesLoaded, clearSearchedRequests, setIsRefreshing, setSearchedRequests]);

    const searchRequestsByCarSpecs = useCallback(async ({
        makeId,
        modelId,
        year,
        startDate,
        endDate,
        offset = 0,
        limit = 50
    }: {
        makeId?: string;
        modelId?: string;
        year?: number | null;
        startDate?: string | null;
        endDate?: string | null;
        offset?: number;
        limit?: number;
    }): Promise<{ data: InspectionRequest[]; hasMore: boolean }> => {
        if (!makeId && !modelId && !year && !startDate && !endDate) {
            return { data: [], hasMore: false };
        }

        const toBoundaryIso = (dateStr: string, isEnd: boolean): string => {
            if (dateStr.includes('T')) return dateStr;
            const parts = dateStr.split('-').map(Number);
            if (parts.length === 3 && parts.every(n => !isNaN(n))) {
                const [y, m, d] = parts;
                const dt = isEnd
                    ? new Date(y, m - 1, d, 23, 59, 59, 999)
                    : new Date(y, m - 1, d, 0, 0, 0, 0);
                return dt.toISOString();
            }
            const fallback = new Date(dateStr);
            if (isEnd) fallback.setHours(23, 59, 59, 999);
            else fallback.setHours(0, 0, 0, 0);
            return fallback.toISOString();
        };

        const startIso = startDate ? toBoundaryIso(startDate, false) : null;
        const endIso = endDate ? toBoundaryIso(endDate, true) : null;
        const hasCarFilters = Boolean(makeId || modelId || year);

        try {
            const selectCols = hasCarFilters
                ? `${LIGHTWEIGHT_REQUEST_COLUMNS}, cars!inner(id, make_id, model_id, year)`
                : LIGHTWEIGHT_REQUEST_COLUMNS;

            let query = supabase
                .from('inspection_requests')
                .select(selectCols)
                .order('created_at', { ascending: false })
                .range(offset, offset + limit);

            if (makeId) {
                query = query.eq('cars.make_id', makeId);
            }
            if (modelId) {
                query = query.eq('cars.model_id', modelId);
            }
            if (year) {
                query = query.eq('cars.year', year);
            }
            if (startIso) {
                query = query.gte('created_at', startIso);
            }
            if (endIso) {
                query = query.lte('created_at', endIso);
            }

            const { data, error } = await query;

            if (!error && data) {
                const hasMore = data.length > limit;
                const sliced = hasMore ? data.slice(0, limit) : data;
                const cleanRequests: InspectionRequest[] = sliced.map((row: any) => {
                    const { cars: _joinedCar, ...req } = row;
                    return req as InspectionRequest;
                });

                if (cleanRequests.length > 0) {
                    await ensureEntitiesLoaded(cleanRequests);
                }
                return { data: cleanRequests, hasMore };
            }

            if (!hasCarFilters) {
                console.error('Date-only search failed:', error);
                return { data: [], hasMore: false };
            }

            // Fallback: Two-step query if embedded join fails
            console.warn('Inner join car specs search failed, using fallback:', error);
            let carQuery = supabase.from('cars').select('id');
            if (makeId) carQuery = carQuery.eq('make_id', makeId);
            if (modelId) carQuery = carQuery.eq('model_id', modelId);
            if (year) carQuery = carQuery.eq('year', year);

            const { data: matchedCars, error: carsError } = await carQuery.limit(1000);
            if (carsError || !matchedCars || matchedCars.length === 0) {
                return { data: [], hasMore: false };
            }

            const matchedCarIds = matchedCars.map(c => c.id);
            let reqQuery = supabase
                .from('inspection_requests')
                .select(LIGHTWEIGHT_REQUEST_COLUMNS)
                .in('car_id', matchedCarIds)
                .order('created_at', { ascending: false })
                .range(offset, offset + limit);

            if (startIso) reqQuery = reqQuery.gte('created_at', startIso);
            if (endIso) reqQuery = reqQuery.lte('created_at', endIso);

            const { data: reqs, error: reqsError } = await reqQuery;

            if (reqsError || !reqs) {
                return { data: [], hasMore: false };
            }

            const hasMore = reqs.length > limit;
            const cleanRequests = (hasMore ? reqs.slice(0, limit) : reqs) as InspectionRequest[];
            if (cleanRequests.length > 0) {
                await ensureEntitiesLoaded(cleanRequests);
            }
            return { data: cleanRequests, hasMore };
        } catch (err) {
            console.error('Error in searchRequestsByCarSpecs:', err);
            return { data: [], hasMore: false };
        }
    }, [ensureEntitiesLoaded]);

    const fetchClientRequests = useCallback(async (clientId: string): Promise<InspectionRequest[]> => {
        const { data } = await supabase.from('inspection_requests').select('*').eq('client_id', clientId).order('created_at', { ascending: false });
        if (data) {
            await ensureEntitiesLoaded(data);
            return data;
        }
        return [];
    }, [ensureEntitiesLoaded]);

    const fetchClientRequestsFiltered = useCallback(async (clientId: string, startDate?: string, endDate?: string, onlyUnpaid?: boolean, limit?: number): Promise<InspectionRequest[]> => {
        let query = supabase.from('inspection_requests').select('*').eq('client_id', clientId).order('created_at', { ascending: false });
        if (startDate) query = query.gte('created_at', startDate);
        if (endDate) query = query.lte('created_at', endDate);
        if (onlyUnpaid) query = query.eq('payment_type', PaymentType.Unpaid).neq('status', RequestStatus.WAITING_PAYMENT);

        if (limit) {
            query = query.limit(limit);
        } else if (!startDate && !endDate && !onlyUnpaid) {
            query = query.limit(100);
        }

        const { data, error } = await query;
        if (error) {
            addNotification({ title: 'خطأ', message: 'فشل تحميل سجل الطلبات.', type: 'error' });
            return [];
        }
        if (data) {
            await ensureEntitiesLoaded(data);
            return data as InspectionRequest[];
        }
        return [];
    }, [ensureEntitiesLoaded, addNotification]);

    const getClientFinancialSummary = useCallback(async (clientId: string) => {
        try {
            // Fetch all unpaid requests for Aged Debt calculation
            const { data: unpaid, error: unpaidError } = await supabase
                .from('inspection_requests')
                .select('*')
                .eq('client_id', clientId)
                .eq('payment_type', PaymentType.Unpaid)
                .neq('status', 'cancelled')
                .neq('status', RequestStatus.WAITING_PAYMENT)
                .order('created_at', { ascending: false });

            if (unpaidError) throw unpaidError;

            // Fetch total paid amount and total revenue
            // Since we don't have a reliable server-side sum() without RPC, 
            // and usually clients have manageable number of requests, we fetch prices.
            // For extreme cases, we might need an RPC later.
            const { data: allPrices, error: priceError } = await supabase
                .from('inspection_requests')
                .select('price, payment_type, status')
                .eq('client_id', clientId)
                .neq('status', 'cancelled');

            if (priceError) throw priceError;

            const totalRevenue = (allPrices || []).reduce((acc, curr) => acc + (curr.price || 0), 0);
            const totalPaid = (allPrices || [])
                .filter(req => req.payment_type !== PaymentType.Unpaid && req.status !== RequestStatus.WAITING_PAYMENT)
                .reduce((acc, curr) => acc + (curr.price || 0), 0);

            // Get last visit separately to ensure we have it even if it's paid
            const { data: lastReq } = await supabase
                .from('inspection_requests')
                .select('*')
                .eq('client_id', clientId)
                .order('created_at', { ascending: false })
                .limit(1);

            return {
                unpaidRequests: unpaid || [],
                totalRevenue,
                totalPaid,
                lastRequest: (lastReq && lastReq.length > 0) ? lastReq[0] : null
            };
        } catch (e) {
            console.error("Failed to fetch client financial summary", e);
            return {
                unpaidRequests: [],
                totalRevenue: 0,
                totalPaid: 0,
                lastRequest: null
            };
        }
    }, []);

    const fetchRequestsByCarId = useCallback(async (carId: string): Promise<InspectionRequest[]> => {
        // 1. Get the target car to find its identifiers
        let car = cars.find(c => c.id === carId);
        if (!car) {
            const { data } = await supabase.from('cars').select('*').eq('id', carId).single();
            if (data) car = data as Car;
        }

        if (!car) {
            const { data, error } = await supabase.from('inspection_requests').select('*').eq('car_id', carId).order('created_at', { ascending: false });
            if (error) throw error;
            return (data as InspectionRequest[]) || [];
        }

        // 2. Find all car records that share the same plate or VIN (consolidating technical duplicates)
        let identifierConditions = [`id.eq.${car.id}`];
        const carPlate = car.plate_number || car.plate_number_en;
        if (carPlate) {
            const plateVars = getPlateSearchVariations(carPlate);
            plateVars.forEach(v => {
                const safeVal = v.replace(/"/g, '');
                identifierConditions.push(`plate_number.eq."${safeVal}"`);
                identifierConditions.push(`plate_number_en.eq."${safeVal}"`);
            });
        }
        if (car.vin) identifierConditions.push(`vin.eq."${car.vin.trim()}"`);

        const { data: matchingCars } = await supabase
            .from('cars')
            .select('id')
            .or(identifierConditions.join(','));

        const carIds = matchingCars && matchingCars.length > 0 ? Array.from(new Set(matchingCars.map(c => c.id))) : [carId];

        // 3. Fetch all requests for all matching car IDs
        const { data, error } = await supabase
            .from('inspection_requests')
            .select('*')
            .in('car_id', carIds)
            .order('created_at', { ascending: false });

        if (error) throw error;
        const results = (data as InspectionRequest[]) || [];
        if (results.length > 0) {
            await ensureEntitiesLoaded(results);
        }
        return results;
    }, [cars, ensureEntitiesLoaded]);

    const fetchRequestByRequestNumberForAuth = useCallback(async (reqNum: number): Promise<InspectionRequest | null> => {
        const { data, error } = await supabase.from('inspection_requests').select('*').eq('request_number', reqNum).single();
        if (error || !data) return null;
        return data;
    }, []);

    const searchClients = useCallback(async (query: string): Promise<Client[]> => {
        if (!query) return [];
        const cleanDigits = query.replace(/\D/g, '');
        const isNumeric = cleanDigits.length > 0 && query.replace(/[\s+\-()]/g, '') === cleanDigits;
        
        if (isNumeric && cleanDigits.length < 7) {
            return [];
        }
        if (!isNumeric && query.trim().length < 2) {
            return [];
        }

        let orConditions = `name.ilike.%${query}%,phone.ilike.%${query}%`;
        if (cleanDigits.length >= 7) {
            const last7 = cleanDigits.slice(-7);
            orConditions += `,phone.ilike.%${cleanDigits}%,phone.ilike.%${last7}%`;
        }

        const { data } = await supabase
            .from('clients')
            .select('*, inspection_requests(count)')
            .or(orConditions)
            .limit(20);

        if (data) {
            return data.map((c: any) => ({
                ...c,
                count: Array.isArray(c.inspection_requests) ? (c.inspection_requests[0]?.count || 0) : (c.count || 0)
            }));
        }
        return [];
    }, []);

    const searchClientsPage = useCallback(async (pageNumber: number, pageSize: number, query?: string, onlyIds?: string[]) => {
        let queryBuilder = supabase.from('clients').select('*, inspection_requests(count)', { count: 'exact' });
        if (query) queryBuilder = queryBuilder.or(`name.ilike.%${query}%,phone.ilike.%${query}%`);
        if (onlyIds) queryBuilder = queryBuilder.in('id', onlyIds);
        const { data, count } = await queryBuilder.range((pageNumber - 1) * pageSize, pageNumber * pageSize - 1);
        return { data: data || [], count: count || 0 };
    }, []);

    const searchCars = useCallback(async (query: string): Promise<Car[]> => {
        if (!query) return [];
        const clean = query.replace(/\s/g, '');
        const { data } = await supabase.from('cars').select('*').or(`plate_number.ilike.%${clean}%,plate_number_en.ilike.%${clean}%,vin.ilike.%${clean}%`).limit(20);
        return data || [];
    }, []);

    const checkCarHistory = useCallback(async (plateNumber: string | null, vin: string | null): Promise<CarHistoryResult | null> => {
        if (!plateNumber && !vin) return null;
        try {
            let foundCar: Car | null = null;

            let query = supabase.from('cars').select('*').limit(5);

            if (plateNumber) {
                const variations = getPlateSearchVariations(plateNumber);
                if (variations.length > 0) {
                    const orFilters = variations.flatMap(v => {
                        const safeVal = v.replace(/"/g, '');
                        return [`plate_number.eq."${safeVal}"`, `plate_number_en.eq."${safeVal}"`];
                    });
                    query = query.or(orFilters.join(','));
                }
            }

            if (vin) {
                const cleanVin = vin.replace(/\s/g, '');
                query = query.or(`vin.ilike.%${cleanVin}%`);
            }

            const { data, error } = await query;

            if (error) {
                console.error("Error searching for car history:", error);
                return null;
            }

            if (data && data.length > 0) {
                // Find all car records that share these identifiers to get consolidated history
                let identifierConditions: string[] = [];
                data.forEach(c => {
                    identifierConditions.push(`id.eq.${c.id}`);
                    const p = c.plate_number || c.plate_number_en;
                    if (p) {
                        const pVars = getPlateSearchVariations(p);
                        pVars.forEach(v => {
                            const safe = v.replace(/"/g, '');
                            identifierConditions.push(`plate_number.eq."${safe}"`);
                            identifierConditions.push(`plate_number_en.eq."${safe}"`);
                        });
                    }
                    if (c.vin) identifierConditions.push(`vin.eq."${c.vin.trim()}"`);
                });

                const { data: matchingCars } = await supabase
                    .from('cars')
                    .select('id, make_id, model_id, year, plate_number, plate_number_en, vin')
                    .or(identifierConditions.join(','));

                const allMatchedCars = matchingCars && matchingCars.length > 0 ? matchingCars : data;
                const carIds = Array.from(new Set(allMatchedCars.map(c => c.id)));

                const { data: requestHistory } = await supabase
                    .from('inspection_requests')
                    .select('*, client:clients(*)')
                    .in('car_id', carIds)
                    .order('created_at', { ascending: false })
                    .limit(10);

                // Pick the best foundCar: prioritize one with requests or with complete metadata
                const carWithRequestsId = requestHistory && requestHistory.length > 0 ? requestHistory[0].car_id : null;
                const bestCar = (allMatchedCars.find(c => c.id === carWithRequestsId) || 
                                 allMatchedCars.find(c => c.make_id && c.model_id) || 
                                 data[0]) as Car;

                foundCar = bestCar;
                // Update local state if not already present
                setCars(prev => prev.find(c => c.id === foundCar!.id) ? prev : [...prev, foundCar!]);

                let lastClient: Client | undefined;
                if (requestHistory && requestHistory.length > 0) {
                    const { data: clientData } = await supabase.from('clients').select('*, inspection_requests(count)').eq('id', requestHistory[0].client_id).single();
                    if (clientData) lastClient = clientData;
                }

                let make_name_ar = '';
                let make_name_en = '';
                let model_name_ar = '';
                let model_name_en = '';

                if (foundCar.make_id) {
                    const { data: makeData } = await supabase
                        .from('car_makes')
                        .select('name_ar, name_en')
                        .eq('id', foundCar.make_id)
                        .maybeSingle();
                    if (makeData) {
                        make_name_ar = makeData.name_ar;
                        make_name_en = makeData.name_en;
                    }
                }

                if (foundCar.model_id) {
                    const { data: modelData } = await supabase
                        .from('car_models')
                        .select('name_ar, name_en')
                        .eq('id', foundCar.model_id)
                        .maybeSingle();
                    if (modelData) {
                        model_name_ar = modelData.name_ar;
                        model_name_en = modelData.name_en;
                    }
                }

                return {
                    car: foundCar,
                    previousRequests: requestHistory || [],
                    lastClient,
                    make_name_ar,
                    make_name_en,
                    model_name_ar,
                    model_name_en
                };
            }
        } catch (e) {
            console.error("Exception in checkCarHistory:", e);
        }
        return null;
    }, []);

    const searchCarMakes = useCallback(async (query: string): Promise<CarMake[]> => {
        if (!query) return [];
        const { data } = await supabase.from('car_makes').select('*').or(`name_ar.ilike.%${query}%,name_en.ilike.%${query}%`).limit(20);
        return data || [];
    }, []);

    const searchCarModels = useCallback(async (makeId: string, query: string): Promise<CarModel[]> => {
        if (!makeId) return [];
        let queryBuilder = supabase.from('car_models').select('*').eq('make_id', makeId);
        if (query) queryBuilder = queryBuilder.or(`name_ar.ilike.%${query}%,name_en.ilike.%${query}%`);
        const { data } = await queryBuilder.limit(20);
        return data || [];
    }, [fetchCarModelsByMake]);

    const login = useCallback(async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
        try {
            const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: password });
            if (error) {
                if (error.message.includes('Email not confirmed')) return { success: false, error: 'البريد الإلكتروني غير مؤكد.' };
                throw error;
            }
            if (data.user) {
                const { data: employeeProfile } = await supabase.from('employees').select('*').eq('id', data.user.id).single();
                if (!employeeProfile) {
                    await supabase.auth.signOut();
                    return { success: false, error: 'لا يوجد ملف موظف.' };
                }

                // Cache user immediately on successful login
                setAuthUser(employeeProfile);
                localStorage.setItem('cached_authUser', JSON.stringify(employeeProfile));
                localStorage.setItem('loginDate', new Date(Date.now() - 4 * 3600 * 1000).toLocaleDateString('en-CA'));
                localStorage.setItem('lastActiveTime', Date.now().toString());

                await sendSystemNotification({
                    title: 'تسجيل دخول',
                    message: `قام **${employeeProfile.name}** بتسجيل الدخول للنظام.`,
                    type: 'login',
                    created_by_name: employeeProfile.name
                });
            }
            return { success: true };
        } catch (e: any) {
            return { success: false, error: e.message || 'حدث خطأ' };
        }
    }, [sendSystemNotification]);

    const updateOwnPassword = useCallback(async (newPassword: string) => {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
    }, []);

    const removeNotification = useCallback((id: string) => setNotifications(prev => prev.filter(n => n.id !== id)), []);

    const showNewRequestSuccessModal = useCallback((requestId: string | null, requestNumber: number | string | null, showWhatsAppButton: boolean = false) => setNewRequestSuccessState({ isOpen: true, requestId, requestNumber, showWhatsAppButton }), []);
    const hideNewRequestSuccessModal = useCallback(() => setNewRequestSuccessState({ isOpen: false, requestId: null, requestNumber: null }), []);

    const showWhatsAppSuccessModal = useCallback((clientName: string, phone: string) => setWhatsappSuccessModal({ isOpen: true, clientName, phone }), []);
    const hideWhatsAppSuccessModal = useCallback(() => setWhatsappSuccessModal(prev => ({ ...prev, isOpen: false })), []);

    const fetchFinancialsData = useCallback(async (filter: 'today' | 'week' | 'month' | 'year'): Promise<{ requests: InspectionRequest[], expenses: Expense[] }> => {
        const now = new Date();
        let startDate: Date;
        if (filter === 'today') startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        else if (filter === 'week') {
            const day = now.getDay();
            const diff = now.getDate() - day + (day === 0 ? -6 : 1);
            startDate = new Date(now.setDate(diff));
            startDate.setHours(0, 0, 0, 0);
        } else if (filter === 'month') startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        else startDate = new Date(now.getFullYear(), 0, 1);
        const { data: requestsData } = await supabase.from('inspection_requests').select('*').eq('status', RequestStatus.COMPLETE).gte('created_at', startDate.toISOString());
        const { data: expensesData } = await supabase.from('expenses').select('*').gte('date', startDate.toISOString());

        const finalRequests = requestsData || [];
        if (finalRequests.length > 0) {
            await ensureEntitiesLoaded(finalRequests);
        }

        return { requests: finalRequests, expenses: expensesData || [] };
    }, [ensureEntitiesLoaded]);

    const uploadImage = useCallback(async (file: File, bucket: string, folder?: string, customFileName?: string): Promise<string> => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error("Not authenticated");

        // If file is already an optimized WebP file, upload directly; otherwise compress (max 1200px, 70% quality)
        const isAlreadyWebP = file.type === 'image/webp' || file.name.endsWith('.webp');
        const fileToUpload = isAlreadyWebP ? file : await compressImageFile(file, { maxWidth: 1200, maxHeight: 1200, quality: 0.7 });

        const fileExt = isAlreadyWebP ? 'webp' : (fileToUpload.name.split('.').pop() || 'jpg');
        const fileName = customFileName 
            ? (customFileName.endsWith(`.${fileExt}`) ? customFileName : `${customFileName}.${fileExt}`) 
            : `${uuidv4()}.${fileExt}`;
        const filePath = folder ? `${folder}/${fileName}` : fileName;

        const { error: uploadError } = await supabase.storage.from(bucket).upload(filePath, fileToUpload, {
            contentType: isAlreadyWebP ? 'image/webp' : (fileToUpload.type || 'image/jpeg')
        });
        if (uploadError) throw uploadError;
        const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
        return data.publicUrl;
    }, []);

    const deleteImage = useCallback(async (imageUrl: string): Promise<void> => {
        try {
            const url = new URL(imageUrl);
            const pathParts = url.pathname.split('/');
            const bucketIndex = pathParts.indexOf('public');
            if (bucketIndex === -1 || bucketIndex + 2 >= pathParts.length) return;
            const bucket = pathParts[bucketIndex + 1];
            const path = pathParts.slice(bucketIndex + 2).join('/');
            await supabase.storage.from(bucket).remove([path]);
        } catch (e) { }
    }, []);

    const fetchInboxMessages = useCallback(async () => {
        if (!authUser) return [];
        const { data, error } = await supabase.from('internal_messages').select('*').eq('receiver_id', authUser.id).order('created_at', { ascending: false });
        if (error) throw error;
        return data as InternalMessage[];
    }, [authUser]);

    const fetchSentMessages = useCallback(async () => {
        if (!authUser) return [];
        const { data, error } = await supabase.from('internal_messages').select('*').eq('sender_id', authUser.id).order('created_at', { ascending: false });
        if (error) throw error;
        return data as InternalMessage[];
    }, [authUser]);

    const factoryResetOperations = useCallback(async () => {
        setIsRefreshing(true);
        try {
            const tables = ['inspection_requests', 'expenses', 'other_revenues', 'notifications', 'internal_messages', 'reservations'];
            for (const table of tables) {
                const { error } = await supabase.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
                if (error) throw error;
            }
            addNotification({ title: 'تم التصفير', message: 'تم مسح جميع العمليات والطلبات والبيانات المالية بنجاح.', type: 'success' });
            fetchRequests();
        } catch (error: any) { addNotification({ title: 'فشل التصفير', message: error.message, type: 'error' }); }
        finally { setIsRefreshing(false); }
    }, [addNotification, fetchRequests]);

    const factoryResetFull = useCallback(async () => {
        setIsRefreshing(true);
        try {
            const tables = ['inspection_requests', 'expenses', 'other_revenues', 'notifications', 'internal_messages', 'reservations'];
            for (const table of tables) {
                const { error } = await supabase.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
                if (error) throw error;
            }
            const parentTables = ['cars', 'clients'];
            for (const table of parentTables) {
                const { error } = await supabase.from(table).delete().neq('id', '00000000-0000-0000-0000-000000000000');
                if (error) throw error;
            }
            addNotification({ title: 'تصفير شامل', message: 'تم مسح العمليات والعملاء والسيارات بنجاح.', type: 'success' });
            fetchRequests();
        } catch (error: any) { addNotification({ title: 'فشل التصفير', message: error.message, type: 'error' }); }
        finally { setIsRefreshing(false); }
    }, [addNotification, fetchRequests]);

    const fetchServerFinancials = useCallback(async (startDate: string, endDate: string, includeCompletedOnly: boolean): Promise<FinancialStats> => {
        let query = supabase.from('inspection_requests').select(`
            id, request_number, client_id, car_id, car_snapshot, price, status, payment_type, 
            split_payment_details, payment_note, broker, created_at, activity_log, technician_assignments, general_notes,
            cars:car_id (
                make:make_id (name_ar, name_en),
                model:model_id (name_ar, name_en)
            )
        `).gte('created_at', startDate).lte('created_at', endDate).order('created_at', { ascending: false });
        if (includeCompletedOnly) query = query.eq('status', RequestStatus.COMPLETE);
        else query = query.neq('status', 'cancelled').neq('status', RequestStatus.WAITING_PAYMENT);
        const { data: requests, error: reqError } = await query;
        if (reqError) throw reqError;

        // Process requests to ensure car_snapshot is populated if missing
        const reqs = (requests || []).map((r: any) => {
            const req = { ...r } as InspectionRequest;
            if (!req.car_snapshot && r.cars) {
                req.car_snapshot = {
                    make_ar: r.cars.make?.name_ar || '',
                    make_en: r.cars.make?.name_en || '',
                    model_ar: r.cars.model?.name_ar || '',
                    model_en: r.cars.model?.name_en || '',
                    year: 0 // Year might be missing in this join, but make/model are most important for the chart
                };
            }
            return req;
        });

        const { data: expenses, error: expError } = await supabase.from('expenses').select('*').gte('date', startDate).lte('date', endDate);
        if (expError) throw expError;
        const { data: revenuesData, error: revError } = await supabase.from('other_revenues').select('*').gte('date', startDate).lte('date', endDate);
        if (revError) throw revError;
        const exps = (expenses as Expense[]).filter(e => e.date >= startDate && e.date <= endDate);
        const revs: Revenue[] = (revenuesData || []).map((r: any) => ({
            id: r.id,
            date: r.date,
            category: r.category,
            description: r.description,
            amount: r.amount,
            payment_method: r.payment_method,
            employeeId: r.employee_id,
            employeeName: r.employee_name
        }));
        const totalRequestsRevenue = reqs.reduce((sum, r) => sum + r.price, 0);
        let cashTotal = 0, cardTotal = 0, transferTotal = 0, unpaidTotal = 0;
        const brokerSummaryMap: Record<string, { name: string, amount: number, count: number }> = {};
        reqs.forEach(req => {
            if (req.payment_type === PaymentType.Split && req.split_payment_details) { cashTotal += req.split_payment_details.cash || 0; cardTotal += req.split_payment_details.card || 0; }
            else if (req.payment_type === PaymentType.Cash) cashTotal += req.price;
            else if (req.payment_type === PaymentType.Card) cardTotal += req.price;
            else if (req.payment_type === PaymentType.Transfer) transferTotal += req.price;
            else if (req.payment_type === PaymentType.Unpaid) unpaidTotal += req.price;
            if (req.broker) {
                const brokerId = req.broker.id, brokerObj = brokers.find(b => b.id === brokerId), brokerName = brokerObj ? brokerObj.name : 'غير معروف', commission = req.broker.commission || 0;
                if (!brokerSummaryMap[brokerId]) brokerSummaryMap[brokerId] = { name: brokerName, amount: 0, count: 0 };
                brokerSummaryMap[brokerId].amount += commission; brokerSummaryMap[brokerId].count += 1;
            }
        });
        const totalOtherRevenue = revs.reduce((sum, r) => sum + r.amount, 0);
        revs.forEach(rev => {
            if (rev.payment_method === PaymentType.Cash) cashTotal += rev.amount;
            else if (rev.payment_method === PaymentType.Card) cardTotal += rev.amount;
            else if (rev.payment_method === PaymentType.Transfer) transferTotal += rev.amount;
        });

        const filteredGeneralExpenses = exps.filter(e => e.category !== 'خصومات' && e.category !== 'سلف');
        const advancesEntries = exps.filter(e => e.category === 'سلف');

        const totalRevenue = totalRequestsRevenue + totalOtherRevenue,
            actualCashFlow = cashTotal + cardTotal + transferTotal,
            totalExpenses = filteredGeneralExpenses.reduce((sum, e) => sum + e.amount, 0),
            totalAdvances = advancesEntries.reduce((sum, e) => sum + e.amount, 0),
            totalCommissions = reqs.reduce((sum, r) => sum + (r.broker?.commission || 0), 0),
            netProfit = actualCashFlow - totalExpenses - totalCommissions - totalAdvances;
        const dailyMap: Record<string, any> = {};
        const addToDaily = (dateStr: string, key: string, value: number) => {
            if (!dailyMap[dateStr]) dailyMap[dateStr] = { date: dateStr, cars: 0, revenue: 0, cash: 0, card: 0, transfer: 0, unpaid: 0, expenses: 0, commission: 0 };
            dailyMap[dateStr][key] += value;
        };
        reqs.forEach(req => {
            const dateKey = new Date(req.created_at).toLocaleDateString('en-CA');
            addToDaily(dateKey, 'cars', 1); addToDaily(dateKey, 'revenue', req.price); addToDaily(dateKey, 'commission', (req.broker?.commission || 0));
            if (req.payment_type === PaymentType.Split && req.split_payment_details) { addToDaily(dateKey, 'cash', req.split_payment_details.cash); addToDaily(dateKey, 'card', req.split_payment_details.card); }
            else if (req.payment_type === PaymentType.Cash) addToDaily(dateKey, 'cash', req.price);
            else if (req.payment_type === PaymentType.Card) addToDaily(dateKey, 'card', req.price);
            else if (req.payment_type === PaymentType.Transfer) addToDaily(dateKey, 'transfer', req.price);
            else if (req.payment_type === PaymentType.Unpaid) addToDaily(dateKey, 'unpaid', req.price);
        });
        revs.forEach(rev => { const dateKey = new Date(rev.date).toLocaleDateString('en-CA'); addToDaily(dateKey, 'revenue', rev.amount); if (rev.payment_method === PaymentType.Cash) addToDaily(dateKey, 'cash', rev.amount); else if (rev.payment_method === PaymentType.Card) addToDaily(dateKey, 'card', rev.amount); else if (rev.payment_method === PaymentType.Transfer) addToDaily(dateKey, 'transfer', rev.amount); });
        exps.forEach(exp => {
            if (exp.category !== 'خصومات' && exp.category !== 'سلف') {
                const dateKey = new Date(exp.date).toLocaleDateString('en-CA');
                addToDaily(dateKey, 'expenses', exp.amount);
            }
        });
        const ledgerData = Object.values(dailyMap).sort((a: any, b: any) => b.date.localeCompare(a.date));
        const dailyRevenueChart = ledgerData.map((d: any) => ({ label: new Date(d.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' }), value: d.revenue })).reverse();
        const paymentDistribution = [{ label: 'نقدي', value: cashTotal, color: '#10b981' }, { label: 'بطاقة', value: cardTotal, color: '#3b82f6' }, { label: 'تحويل', value: transferTotal, color: '#f59e0b' }, { label: 'آجل', value: unpaidTotal, color: '#ef4444' }].filter(d => d.value > 0);
        const today = new Date(), thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(today.getDate() - 30);
        const { data: historicalData } = await supabase.from('inspection_requests').select('price, created_at').gte('created_at', thirtyDaysAgo.toISOString()).lte('created_at', today.toISOString()).eq('status', RequestStatus.COMPLETE);
        const historyMap: Record<string, number> = {};
        (historicalData || []).forEach((r: any) => { const d = new Date(r.created_at).toLocaleDateString('en-CA'); historyMap[d] = (historyMap[d] || 0) + r.price; });
        const trendPoints: { x: number; y: number; dateStr: string }[] = [], historyForChart: { date: string; value: number; label: string }[] = [];
        for (let i = 29; i >= 0; i--) { const d = new Date(); d.setDate(today.getDate() - i); const dateStr = d.toLocaleDateString('en-CA'), val = historyMap[dateStr] || 0; trendPoints.push({ x: 29 - i, y: val, dateStr }); if (i < 14) historyForChart.push({ date: dateStr, value: val, label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' }) }); }
        const n = trendPoints.length, sumX = trendPoints.reduce((acc, p) => acc + p.x, 0), sumY = trendPoints.reduce((acc, p) => acc + p.y, 0), sumXY = trendPoints.reduce((acc, p) => acc + p.x * p.y, 0), sumXX = trendPoints.reduce((acc, p) => acc + p.x * p.x, 0), slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumY || 1), intercept = (sumY - slope * sumX) / n;
        const forecastData: { date: string; value: number; label: string }[] = [];
        for (let i = 1; i <= 7; i++) { const nextX = 29 + i, predictedY = Math.max(0, slope * nextX + intercept), nextDate = new Date(); nextDate.setDate(today.getDate() + i); forecastData.push({ date: nextDate.toLocaleDateString('en-CA'), value: Math.round(predictedY), label: nextDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric' }) }); }
        const trendDirection = slope > 50 ? 'up' : slope < -50 ? 'down' : 'flat';
        await ensureEntitiesLoaded(reqs);
        return {
            totalRevenue,
            totalOtherRevenue,
            grandTotal: totalRevenue,
            actualCashFlow,
            cashTotal,
            cardTotal,
            transferTotal,
            unpaidTotal,
            totalExpenses,
            totalAdvances,
            totalCommissions,
            netProfit,
            ledgerData,
            daily: dailyMap,
            dailyRevenueChart,
            paymentDistribution,
            brokerSummary: Object.values(brokerSummaryMap),
            forecast: { history: historyForChart, data: forecastData, trend: trendDirection },
            filteredRequests: reqs,
            filteredExpenses: filteredGeneralExpenses,
            filteredRevenues: revs,
            filteredAdvances: advancesEntries
        };
    }, [brokers, ensureEntitiesLoaded]);

    const fetchServerExpenses = useCallback(async (startDate: string, endDate: string): Promise<Expense[]> => {
        const { data, error } = await supabase.from('expenses')
            .select('*')
            .neq('category', 'خصومات')
            .neq('category', 'سلف')
            .gte('date', startDate)
            .lte('date', endDate)
            .order('date', { ascending: false });
        if (error) throw error;
        return (data as Expense[]) || [];
    }, []);

    const fetchServerRevenues = useCallback(async (startDate: string, endDate: string): Promise<Revenue[]> => {
        const { data, error } = await supabase.from('other_revenues').select('*').gte('date', startDate).lte('date', endDate).order('date', { ascending: false });
        if (error) throw error;
        return (data || []).map((r: any) => ({ id: r.id, date: r.date, category: r.category, description: r.description, amount: r.amount, payment_method: r.payment_method, employeeId: r.employee_id, employeeName: r.employee_name }));
    }, []);

    const searchArchive = useCallback(async (params: { startDate: string; endDate: string; query?: string }): Promise<string[]> => {
        setIsRefreshing(true);
        try {
            let requestQuery = supabase.from('inspection_requests')
                .select('car_id, client_id')
                .gte('created_at', params.startDate)
                .lte('created_at', params.endDate);

            if (params.query) {
                const q = params.query.trim();
                const cleanQ = q.replace(/\s/g, '');

                const { data: matchedCars } = await supabase.from('cars').select('id')
                    .or(`plate_number.ilike.%${cleanQ}%,plate_number_en.ilike.%${cleanQ}%,vin.ilike.%${cleanQ}%`);
                const carIdsFromCars = matchedCars?.map(c => c.id) || [];

                const { data: matchedClients } = await supabase.from('clients').select('id')
                    .or(`name.ilike.%${q}%,phone.ilike.%${q}%`);
                const clientIdsFromClients = matchedClients?.map(c => c.id) || [];

                if (carIdsFromCars.length > 0 || clientIdsFromClients.length > 0) {
                    let orParts = [];
                    if (carIdsFromCars.length > 0) orParts.push(`car_id.in.(${carIdsFromCars.join(',')})`);
                    if (clientIdsFromClients.length > 0) orParts.push(`client_id.in.(${clientIdsFromClients.join(',')})`);
                    requestQuery = requestQuery.or(orParts.join(','));
                } else {
                    return [];
                }
            }

            const { data, error } = await requestQuery;
            if (error) throw error;
            return Array.from(new Set((data || []).map(r => r.car_id)));
        } catch (e) {
            console.error("Archive search error:", e);
            return [];
        } finally {
            setIsRefreshing(false);
        }
    }, [setIsRefreshing]);

    const fetchPayrollDraft = useCallback(async (month: number, year: number): Promise<PayrollDraft | null> => {
        const { data, error } = await supabase.from('payroll_drafts').select('*').eq('month', month).eq('year', year).maybeSingle();
        if (error) return null;
        if (!data) return null;
        return { id: data.id, month: data.month, year: data.year, items: data.draft_data.items as PayrollItem[], last_updated: data.last_updated, status: data.status };
    }, []);

    const savePayrollDraft = useCallback(async (draft: PayrollDraft) => {
        const payload = { month: draft.month, year: draft.year, draft_data: { items: draft.items }, last_updated: new Date().toISOString(), status: draft.status || 'draft' };
        const { error } = await supabase.from('payroll_drafts').upsert(payload, { onConflict: 'month,year' });
        if (error) throw error;
    }, []);

    const checkIfEmployeePaidThisMonth = useCallback(async (employeeId: string, month: number, year: number): Promise<boolean> => {
        const { data, error } = await supabase.from('expenses').select('id').eq('category', 'رواتب').ilike('description', `% [ID: ${employeeId}] % `).ilike('description', ` % شهر ${month}/${year}%`).limit(1);
        if (error) return false;
        return data && data.length > 0;
    }, []);

    const fetchEmployeeTransactionsForMonth = useCallback(async (employeeId: string, month: number, year: number): Promise<Expense[]> => {
        if (!month || !year || isNaN(month) || isNaN(year)) {
            console.warn("Invalid month or year passed to fetchEmployeeTransactionsForMonth", { month, year });
            return [];
        }

        try {
            const start = new Date(year, month - 1, 1).toISOString();
            const end = new Date(year, month, 0, 23, 59, 59, 999).toISOString();
            const { data, error } = await supabase.from('expenses').select('*').in('category', ['خصومات', 'سلف', 'مكافآت']).ilike('description', `%[ID:${employeeId}]%`).gte('date', start).lte('date', end).order('date', { ascending: true });
            if (error) return [];
            return data as Expense[];
        } catch (e) {
            console.error("Error in fetchEmployeeTransactionsForMonth:", e);
            return [];
        }
    }, []);

    const fetchReservations = useCallback(async () => {
        try {
            const { data, error } = await supabase.from('reservations')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(100);

            if (error) throw error;
            setReservations(data || []);
        } catch (e) {
            console.error("Failed to fetch reservations:", e);
        }
    }, []);

    const parseReservationText = useCallback(async (text: string): Promise<Partial<Reservation>> => {
        // Clean text from source tags like [المصدر: ...]
        const cleanText = text.replace(/\[المصدر:.*?\]/g, '').replace(/\[رداً على:.*?\]/g, '').trim();

        // Try traditional format first
        const extract = (key: string) => {
            const regex = new RegExp(`\\*${key}:\\*\\s*([^\\n\\r]+)`);
            const match = text.match(regex);
            return match ? match[1].trim() : '';
        };

        let client_name = extract('اسم العميل');
        let client_phone = extract('رقم الهاتف');
        let car_details = '';
        let price: number | undefined = undefined;
        let notes = '';

        // Check for the new format with 📌
        if (text.includes('📌')) {
            const lines = text.split('\n').map(l => l.trim()).filter(l => l);

            // Find the line with 📌
            const carLineIndex = lines.findIndex(l => l.includes('📌'));
            if (carLineIndex !== -1) {
                car_details = lines[carLineIndex].replace('📌', '').trim();

                // Usually the lines following are price and notes
                for (let i = carLineIndex + 1; i < lines.length; i++) {
                    const line = lines[i];
                    if (line.includes('[المصدر:')) continue;

                    // Convert Arabic numerals to English
                    const engLine = arabicToEnglishNumerals(line);
                    // Check if it's a price (just numbers)
                    const numericMatch = engLine.match(/^(\d+(\.\d+)?)$/);

                    if (numericMatch && price === undefined) {
                        price = Number(numericMatch[1]);
                    }
                }
            }

            // Search for a phone number in the entire text
            // Matches common formats like 05xxxxxxxx or +966xxxxxxxx
            const phoneRegex = /(?:\+?966|0)?5\d{8}\b/;
            const phoneMatch = text.match(phoneRegex);
            if (phoneMatch) {
                client_phone = phoneMatch[0];
            }

            // The user requested NOT to fill notes automatically for this format
            notes = '';
        } else {
            // Traditional format
            const make = extract('الشركة');
            const model = extract('الموديل');
            const year = extract('سنة الصنع');
            const parts = [make, model, year].filter(p => p);
            car_details = parts.length > 0 ? parts.join(' - ') : '';

            const priceStr = extract('السعر');
            if (priceStr) {
                price = Number(arabicToEnglishNumerals(priceStr).replace(/[^0-9.]/g, ''));
            }
            notes = cleanText;
        }

        return {
            client_name: client_name || undefined,
            client_phone: client_phone || undefined,
            car_details,
            price,
            notes: notes.trim()
        };
    }, []);

    const fetchArchiveData = useCallback(async (startDate: string, endDate: string, query?: string): Promise<ArchiveResult[]> => {
        setIsRefreshing(true);
        try {
            let requestQuery = supabase.from('inspection_requests')
                .select('car_id, client_id, created_at')
                .gte('created_at', startDate)
                .lte('created_at', endDate);

            if (query) {
                const q = query.trim();
                const cleanQ = q.replace(/\s/g, '');

                const { data: matchedCars } = await supabase.from('cars').select('id')
                    .or(`plate_number.ilike.%${cleanQ}%,plate_number_en.ilike.%${cleanQ}%,vin.ilike.%${cleanQ}%`);
                const carIdsFromCars = matchedCars?.map(c => c.id) || [];

                const { data: matchedClients } = await supabase.from('clients').select('id')
                    .or(`name.ilike.%${q}%,phone.ilike.%${q}%`);
                const clientIdsFromClients = matchedClients?.map(c => c.id) || [];

                if (carIdsFromCars.length > 0 || clientIdsFromClients.length > 0) {
                    let orParts = [];
                    if (carIdsFromCars.length > 0) orParts.push(`car_id.in.(${carIdsFromCars.join(',')})`);
                    if (clientIdsFromClients.length > 0) orParts.push(`client_id.in.(${clientIdsFromClients.join(',')})`);
                    requestQuery = requestQuery.or(orParts.join(','));
                } else {
                    return [];
                }
            }

            const { data: requestData, error: reqError } = await requestQuery;
            if (reqError) throw reqError;

            const carIds = Array.from(new Set((requestData || []).map((r: any) => r.car_id))) as string[];
            if (carIds.length === 0) return [];

            const { data: carsData, error: carError } = await supabase.from('cars').select('*').in('id', carIds);
            if (carError) throw carError;

            const clientIds = Array.from(new Set((requestData || []).map((r: any) => r.client_id))) as string[];
            const { data: clientsData, error: clientError } = await supabase.from('clients').select('*, inspection_requests(count)').in('id', clientIds);
            if (clientError) throw clientError;

            const carMap = new Map<string, Car>((carsData as Car[] || []).map((c) => [c.id, c]));
            const clientMap = new Map<string, Client>((clientsData as Client[] || []).map((c) => [c.id, c]));

            const results: ArchiveResult[] = [];
            for (const carId of carIds) {
                const car = carMap.get(carId);
                if (!car) continue;

                const carRequestsInPeriod = (requestData || [])
                    .filter((r: any) => r.car_id === carId)
                    .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

                if (carRequestsInPeriod.length === 0) continue;
                const lastRequest = carRequestsInPeriod[0];
                const client = clientMap.get(lastRequest.client_id);

                const make = carMakes.find(m => m.id === car.make_id);
                const model = carModels.find(m => m.id === car.model_id);

                results.push({
                    id: car.id,
                    car: { ...car, make, model },
                    client,
                    lastVisit: lastRequest.created_at,
                    visitCount: carRequestsInPeriod.length
                });
            }
            return results;
        } catch (e) {
            console.error("Fetch archive data error:", e);
            return [];
        } finally {
            setIsRefreshing(false);
        }
    }, [carMakes, carModels, setIsRefreshing]);

    const sendWhatsAppMessage = useCallback(async (phone: string, text: string, clientName?: string, options?: { suppressModal?: boolean, successMessage?: string }): Promise<boolean> => {
        const mode = settings.whatsappMode || 'manual';
        const apiUrl = settings.whatsappApiUrl;
        let success = false;

        // Clean and format phone number to international Saudi standard without a leading plus or zero
        const normalizedInput = arabicToEnglishNumerals(String(phone || ''));
        let cleanPhone = normalizedInput.replace(/\D/g, '');
        if (cleanPhone.startsWith('00966')) {
            cleanPhone = cleanPhone.substring(2);
        } else if (cleanPhone.startsWith('0')) {
            cleanPhone = '966' + cleanPhone.substring(1);
        } else if (cleanPhone.startsWith('5') && cleanPhone.length === 9) {
            cleanPhone = '966' + cleanPhone;
        }

        if (mode === 'api' && apiUrl) {
            try {
                const response = await fetch(`${apiUrl.replace(/\/$/, '')}/api/send`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'ngrok-skip-browser-warning': 'true',
                        'Authorization': `Bearer ${settings.whatsappApiKey || ''}`,
                    },
                    body: JSON.stringify({ phone: cleanPhone, message: text }),
                });

                if (response.ok) {
                    console.log('WhatsApp API Success for:', cleanPhone);
                    const finalClientName = clientName || 'عميل';
                    if (options?.suppressModal) {
                        addNotification({
                            title: 'تم الإرسال',
                            message: options.successMessage || 'تم إرسال رسالة الواتساب بنجاح',
                            type: 'success'
                        });
                    } else {
                        showWhatsAppSuccessModal(finalClientName, cleanPhone);
                    }
                    success = true;
                    setWhatsappApiStatus('connected');
                } else {
                    // console.error('WhatsApp API Error:', await response.text());
                    addNotification({ title: 'فشل الإرسال التلقائي', message: 'تعذر الإرسال عبر الخادم، سيتم فتح الواتساب اليدوي', type: 'warning' });
                    setWhatsappApiStatus('disconnected');
                }
            } catch (error) {
                // console.error('WhatsApp API Connection Error:', error);
                addNotification({ title: 'فشل الاتصال بالخادم', message: 'تعذر الاتصال بخادم الواتساب، سيتم فتح الواتساب اليدوي', type: 'warning' });
                setWhatsappApiStatus('disconnected');
            }
        }

        if (!success) {
            // Fallback to manual mode
            const encodedText = encodeURIComponent(text);
            window.open(`https://wa.me/${cleanPhone}?text=${encodedText}`, '_blank');
            success = true;
        }

        // Save to database regardless of mode (so it shows in history)
        try {
            const { data, error } = await supabase.from('whatsapp_messages').insert({
                phone: cleanPhone,
                message: text,
                name: clientName || null,
                direction: 'outgoing',
                is_read: true,
                created_at: new Date().toISOString()
            }).select().single();

            if (!error && data) {
                setWhatsappMessages(prev => [data as WhatsAppMessage, ...prev]);
            }
        } catch (e) {
            console.error("Failed to save outgoing WhatsApp message to DB:", e);
        }

        return success;
    }, [settings.whatsappMode, settings.whatsappApiUrl, settings.whatsappApiKey, addNotification, showWhatsAppSuccessModal, setWhatsappMessages]);

    const checkWhatsAppStatus = useCallback(async () => {
        const mode = settings.whatsappMode || 'manual';
        const apiUrl = settings.whatsappApiUrl;

        if (mode !== 'api' || !apiUrl) {
            setWhatsappApiStatus('disconnected');
            return;
        }

        setWhatsappApiStatus('checking');
        try {
            const baseUrl = apiUrl.replace(/\/$/, '');
            // First attempt with /api/status - which we use in the settings page
            let response = await fetch(`${baseUrl}/api/status`, {
                method: 'GET',
                headers: {
                    'ngrok-skip-browser-warning': 'true',
                    'Authorization': `Bearer ${settings.whatsappApiKey || ''}`,
                }
            });

            // If /api/status is not found, try /api/health
            if (!response.ok && response.status === 404) {
                response = await fetch(`${baseUrl}/api/health`, {
                    method: 'GET',
                    headers: {
                        'ngrok-skip-browser-warning': 'true',
                        'Authorization': `Bearer ${settings.whatsappApiKey || ''}`,
                    }
                });
            }

            // If we got ANY response from the server (even 401 as long as it's the server responding), 
            // it means the host is up.
            if (response.ok || response.status === 401 || response.status === 403) {
                // 401/403 means Unauthorized but server is alive and responding to our auth
                setWhatsappApiStatus('connected');
            } else {
                setWhatsappApiStatus('disconnected');
            }
        } catch (error) {
            // Avoid flooding the console with errors if the API is simply down or unreachable
            // This is common and not "dangerous", so we just set status to disconnected
            setWhatsappApiStatus('disconnected');

            // Log as a warning instead of error to avoid red noise in console
            // only if it's a fetch/network error
            if (error instanceof Error && (error.message.includes('fetch') || error.message.includes('NetworkError'))) {
                // console.warn('WhatsApp API connectivity check failed (API may be offline):', error.message);
            } else {
                // console.error('WhatsApp Status Check Error:', error);
            }
        }
    }, [settings.whatsappMode, settings.whatsappApiUrl, settings.whatsappApiKey]);

    // Periodically and on focus check WhatsApp status
    useEffect(() => {
        if (settings.whatsappMode === 'api' && settings.whatsappApiUrl && authUser) {
            checkWhatsAppStatus();
            const interval = setInterval(checkWhatsAppStatus, 2 * 60 * 1000); // Check every 2 minutes

            const handleVisibilityOrFocus = () => {
                if (document.visibilityState === 'visible') {
                    checkWhatsAppStatus();
                }
            };

            document.addEventListener('visibilitychange', handleVisibilityOrFocus);
            window.addEventListener('focus', handleVisibilityOrFocus);

            return () => {
                clearInterval(interval);
                document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
                window.removeEventListener('focus', handleFocusOrVisibility => { });
                window.removeEventListener('focus', handleVisibilityOrFocus);
            };
        }
    }, [settings.whatsappMode, settings.whatsappApiUrl, authUser, checkWhatsAppStatus]);

    const value: AppContextType = {
        theme, toggleTheme, themeSetting, setThemeSetting, page, setPage, goBack, settingsPage, setSettingsPage,
        requests, setRequests, pendingRequests, addPendingRequest, updatePendingRequest, deletePendingRequest, convertPendingToOfficialRequest, clients, systemDefaultClient, setClients, cars, setCars, carMakes, carModels, fetchCarModelsByMake, inspectionTypes, brokers, employees, expenses, technicians,
        loadMoreRequests, hasMoreRequests, isLoadingMore, searchRequestByNumber, searchRequestsByCarSpecs, clearSearchedRequests, searchedRequests, setSearchedRequests,
        searchQuery, setSearchQuery, highlightedRequestId, triggerHighlight,
        customFindingCategories, predefinedFindings, selectedRequestId, setSelectedRequestId, selectedClientId, setSelectedClientId,
        authUser, setAuthUser, login, logout, updateOwnPassword, settings, updateSettings, addRequest, addRequestOptimized, updateRequest, deleteRequest, deleteRequestsBatch,
        fetchAndUpdateSingleRequest, updateRequestAndAssociatedData, addClient, updateClient, deleteClient, ensureLocalClient, addCar,
        uploadImage, deleteImage, addInspectionType, updateInspectionType, deleteInspectionType, addFindingCategory,
        updateFindingCategory, deleteFindingCategory, addPredefinedFinding, updatePredefinedFinding, deletePredefinedFinding,
        addCarMake, addCarMakesBulk, updateCarMake, deleteCarMake, deleteAllCarMakes, addCarModel, addCarModelsBulk,
        updateCarModel, deleteCarModel, deleteModelsByMakeId, addBroker, updateBroker, deleteBroker, addEmployee,
        updateEmployee, adminChangePassword, deleteEmployee, addExpense, updateExpense, deleteExpense, notifications, addNotification,
        deleteNotification,
        removeNotification, appNotifications, markNotificationAsRead, markAllNotificationsAsRead, confirmModalState,
        showConfirmModal, hideConfirmModal, isLoading, isRefreshing, isSetupComplete, startSetupProcess, can,
        financialReport, setFinancialReport,
        findOrCreateCarMake, findOrCreateCarModel, initialRequestModalState, setInitialRequestModalState,
        currentDbUsage, currentStorageUsage, newRequestSuccessState, showNewRequestSuccessModal, hideNewRequestSuccessModal,
        whatsappSuccessModal, showWhatsAppSuccessModal, hideWhatsAppSuccessModal,
        whatsappApiStatus, setWhatsappApiStatus, checkWhatsAppStatus,
        shouldPrintDraft, setShouldPrintDraft, fetchFinancialsData, createActivityLog, systemLogs, searchClients,
        searchCars, searchClientsPage, fetchClientRequests, fetchClientRequestsFiltered, getClientFinancialSummary, fetchRequestsByCarId, fetchRequestByRequestNumber, fetchRequestByRequestNumberForAuth, fetchRequestsByDateRange, fetchRequestsCount, fetchClientsCount,
        checkCarHistory,
        unreadMessagesCount, fetchInboxMessages, fetchSentMessages, sendInternalMessage, markMessageAsRead,
        whatsappMessages, unreadWhatsAppCount, latestWhatsAppMessage, setLatestWhatsAppMessage, markWhatsAppAsRead, deleteWhatsAppMessages, sendWhatsAppMessage,
        isFocusMode, setIsFocusMode, hasUnsavedChanges, setHasUnsavedChanges, isMailboxOpen, setIsMailboxOpen,
        searchCarMakes, searchCarModels, searchArchive, expandedArchiveCarId, setExpandedArchiveCarId, addTechnician, updateTechnician, deleteTechnician,
        deferredPrompt, installPwa,
        factoryResetOperations, factoryResetFull,
        fetchServerFinancials, fetchServerExpenses, fetchServerRevenues, addRevenue, deleteRevenue, fetchArchiveData, fetchCarMakes,
        fetchPayrollDraft, savePayrollDraft, checkIfEmployeePaidThisMonth, fetchEmployeeTransactionsForMonth,
        isSessionError,
        incomingRequest, setIncomingRequest,
        reservations, fetchReservations, addReservation, updateReservationStatus, updateReservation, deleteReservation, searchReservations, parseReservationText,
        fetchRequestTabContent, fetchFullRequestForSave, isOnline, realtimeStatus, retryConnection, refreshSessionAndReload,
        lastRemoteDeleteId, setLastRemoteDeleteId,
        lastUpdatedRequest,
        lastUpdatedClient,
        lastUpdatedCar,
        fetchPaperArchiveRequests,
        fetchAllPaperArchiveRequests,
        fetchClientsWithDebtIds,
        fetchRequests,
        syncDeltas,
        isCreatingRequest,
        setIsCreatingRequest,
        isSettingsLoaded,
        setIsSettingsLoaded,
        isInitializedFromCache,
        ensureEntitiesLoaded,
        refreshEntitiesForRequests,
        onlineEmployeeIds,
        onlineStaffMap,
        lastSeenStaffMap,
        activeStaffAlert,
        dismissActiveStaffAlert
    };

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useAppContext = (): AppContextType => {
    const context = useContext(AppContext);
    if (!context) throw new Error('useAppContext must be used within an AppProvider');
    return context;
};