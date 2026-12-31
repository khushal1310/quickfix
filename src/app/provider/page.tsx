"use client";

import React, { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/components/ui/toast';
import { Navbar } from '@/components/layout/Navbar';
import { BottomNav } from '@/components/layout/BottomNav';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { 
  Briefcase, Wallet, Clock, CheckCircle, ArrowRight, Loader2, 
  MapPin, Star, Phone, MessageSquare, AlertCircle, Sparkles, Eye, XCircle, ArrowUpRight, ArrowDownLeft, ArrowLeft,
  History, ChevronDown, ChevronUp, Wrench
} from 'lucide-react';
import { formatCurrency, formatDate, getSyncedNow } from '@/lib/utils';
import { LeafletMap } from '@/components/ui/LeafletMap';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getTranslation } from '@/lib/translations';

// Haversine formula to calculate distance in km
function getDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371; // Radius of the earth in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2); 
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)); 
  const d = R * c; // Distance in km
  return d;
}

// Get Badge Details based on completed order counts
function getBadgeDetails(count: number) {
  if (count >= 1000) {
    return { label: 'Platinum', color: 'bg-slate-900 border-slate-500 text-slate-100 dark:bg-slate-800' };
  }
  if (count >= 500) {
    return { label: 'Gold', color: 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400' };
  }
  if (count >= 250) {
    return { label: 'Silver', color: 'bg-slate-500/10 border-slate-500/30 text-slate-500' };
  }
  if (count >= 50) {
    return { label: 'Bronze', color: 'bg-amber-700/10 border-amber-700/30 text-amber-700' };
  }
  return null;
}

// Swipe Button Component for instant matches
function SwipeButton({ onSwipeComplete, text }: { onSwipeComplete: () => void; text: string }) {
  const [swiped, setSwiped] = useState(false);
  const [position, setPosition] = useState(0);
  const sliderRef = useRef<HTMLDivElement>(null);

  const handleStart = (clientX: number) => {
    if (swiped) return;
    const handleMove = (moveEvent: MouseEvent | TouchEvent) => {
      const x = 'touches' in moveEvent ? moveEvent.touches[0].clientX : moveEvent.clientX;
      const sliderWidth = sliderRef.current?.offsetWidth || 200;
      const maxPosition = sliderWidth - 46; // handle width (36px) + padding
      const deltaX = Math.max(0, Math.min(x - clientX, maxPosition));
      setPosition(deltaX);

      if (deltaX >= maxPosition - 5) {
        setSwiped(true);
        setPosition(maxPosition);
        onSwipeComplete();
        cleanup();
      }
    };

    const handleEnd = () => {
      if (!swiped) {
        setPosition(0);
      }
      cleanup();
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleEnd);
      window.removeEventListener('touchmove', handleMove);
      window.removeEventListener('touchend', handleEnd);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleEnd);
    window.addEventListener('touchmove', handleMove, { passive: true });
    window.addEventListener('touchend', handleEnd);
  };

  return (
    <div 
      ref={sliderRef}
      className="relative w-full h-11 bg-muted rounded-xl border border-border overflow-hidden select-none flex items-center justify-center"
    >
      <div 
        className="absolute inset-y-0 left-0 bg-primary/20 rounded-xl transition-all duration-75"
        style={{ width: `${position + 22}px` }}
      />
      <span className="text-xs font-black text-muted-foreground animate-pulse pointer-events-none z-10">
        {swiped ? 'Accepted!' : text}
      </span>
      <div
        onMouseDown={(e) => handleStart(e.clientX)}
        onTouchStart={(e) => handleStart(e.touches[0].clientX)}
        className="absolute left-1 top-1 w-9 h-9 bg-primary hover:bg-primary/95 text-white rounded-lg flex items-center justify-center cursor-grab active:cursor-grabbing shadow-md transition-transform duration-75 z-20"
        style={{ transform: `translateX(${position}px)` }}
      >
        <span className="text-sm font-black">&rarr;</span>
      </div>
    </div>
  );
}

export default function ProviderDashboard() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { success: toastSuccess, error: toastError } = useToast();
  const prevRequestIdsRef = useRef<string[]>([]);

  // Redirect if not authorized
  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.push('/login');
    } else if (!authLoading && user && user.role !== 'provider') {
      router.push(`/${user.role}`);
    }
  }, [isAuthenticated, user, authLoading]);

  // UI States
  const [activeTab, setActiveTab] = useState<'nearby' | 'assigned'>('nearby');
  const [loading, setLoading] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Data States
  const [wallet, setWallet] = useState<any | null>(null);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [nearbyRequests, setNearbyRequests] = useState<any[]>([]);
  const [acceptedRequestsIds, setAcceptedRequestsIds] = useState<string[]>([]);
  const [assignedOrders, setAssignedOrders] = useState<any[]>([]);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);

  // Track dismissed alert popups (so they don't reappear)
  const [dismissedPopups, setDismissedPopups] = useState<string[]>([]);

  // 1-second timer state to drive the ticking countdowns and map route updates
  const [timeTick, setTimeTick] = useState(0);

  const [lang, setLang] = useState<'en' | 'gu' | 'hi'>('en');

  useEffect(() => {
    const savedLang = localStorage.getItem('qf_lang') as any;
    if (savedLang) setLang(savedLang);

    const handleLangChange = () => {
      const updatedLang = localStorage.getItem('qf_lang') as any;
      if (updatedLang) setLang(updatedLang);
    };

    window.addEventListener('qf_language_changed', handleLangChange);
    return () => {
      window.removeEventListener('qf_language_changed', handleLangChange);
    };
  }, []);

  const t = (key: any): string => getTranslation(key, lang);

  // Request notifications permission on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      LocalNotifications.requestPermissions().then((res) => {
        console.log('Local notifications permissions standard:', res.display);
      }).catch((e) => {
        console.warn('Local notifications request permission failed:', e);
      });
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      setTimeTick(t => t + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const getInterpolatedCoordinates = (order: any) => {
    const custLat = order.request?.latitude ?? order.customer?.latitude ?? null;
    const custLng = order.request?.longitude ?? order.customer?.longitude ?? null;

    const lat = providerLat ?? order.provider?.latitude ?? null;
    const lng = providerLng ?? order.provider?.longitude ?? null;

    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      typeof custLat !== 'number' ||
      typeof custLng !== 'number'
    ) {
      return { lat, lng, custLat, custLng, progressPercent: 0, etaMin: 0, hasCoords: false };
    }

    const distance = getDistanceKm(lat, lng, custLat, custLng);
    const etaMin = distance > 0.05 ? Math.max(1, Math.round(distance * 2)) : 0;
    const progressPercent = distance > 0.05 ? Math.max(0, Math.min(95, (1 - distance / 5) * 100)) : 100;

    return { lat, lng, custLat, custLng, progressPercent, etaMin, hasCoords: true };
  };

  // Category details
  const [providerCategory, setProviderCategory] = useState<any | null>(null);
  const [dbUser, setDbUser] = useState<any | null>(null);
  const [providerLat, setProviderLat] = useState<number | null>(null);
  const [providerLng, setProviderLng] = useState<number | null>(null);


  useEffect(() => {
    if (!navigator.geolocation) return;

    let lastDbUpdate = 0;
    let fallbackWatchId: number | null = null;
    let permissionNotified = false;

    const updateLocation = async (pos: GeolocationPosition) => {
      const { latitude, longitude } = pos.coords;
      setProviderLat(latitude);
      setProviderLng(longitude);

      const now = Date.now();
      if (user && now - lastDbUpdate > 4000) {
        lastDbUpdate = now;
        await supabase
          .from('users')
          .update({
            latitude,
            longitude
          })
          .eq('id', user.id);
      }
    };

    // 1. Immediate initial GPS fix (with network fallback)
    navigator.geolocation.getCurrentPosition(
      updateLocation,
      (err) => {
        if (err.code === 1 && !permissionNotified) {
          permissionNotified = true;
          toastError('Location permission denied. Enable GPS in browser settings for live tracking.');
        } else if (err.code !== 1) {
          navigator.geolocation.getCurrentPosition(
            updateLocation,
            (fallbackErr) => console.warn('Initial provider geolocation failed:', fallbackErr),
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );

    // 2. Continuous live tracking with fallback watch
    const watchId = navigator.geolocation.watchPosition(
      updateLocation,
      (err) => {
        console.warn('Provider geolocation watch error:', err);
        if (err.code === 1 && !permissionNotified) {
          permissionNotified = true;
          toastError('Location permission denied. Enable GPS in browser settings for live tracking.');
        } else if (err.code !== 1 && fallbackWatchId === null) {
          fallbackWatchId = navigator.geolocation.watchPosition(
            updateLocation,
            (fbErr) => console.warn('Provider fallback geolocation watch error:', fbErr),
            { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
          );
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
      if (fallbackWatchId !== null) {
        navigator.geolocation.clearWatch(fallbackWatchId);
      }
    };
  }, [user]);

  // Fetch all provider data
  useEffect(() => {
    if (!user) return;

    fetchProviderData(true);

    // Set up real-time subscriptions
    const providerChannel = supabase
      .channel('provider-dashboard-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_requests' }, () => {
        fetchProviderData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'provider_accepts', filter: `provider_id=eq.${user.id}` }, () => {
        fetchProviderData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `provider_id=eq.${user.id}` }, () => {
        fetchProviderData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'wallets', filter: `provider_id=eq.${user.id}` }, () => {
        fetchProviderData();
      })
      .subscribe();

    const interval = setInterval(() => {
      fetchProviderData();
    }, 3000);

    return () => {
      supabase.removeChannel(providerChannel);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchProviderData = async (isFull = false) => {
    if (!user) return;

    try {
      const promises: Promise<any>[] = [
        supabase
          .from('provider_accepts')
          .select('request_id, status')
          .eq('provider_id', user.id),
        supabase
          .from('service_requests')
          .select('*, customer:users(*), category:service_categories(*), request_images(*)')
          .in('status', ['OPEN', 'ACCEPTED']),
        supabase
          .from('orders')
          .select('*, request:service_requests(*), customer:users(*)')
          .eq('provider_id', user.id)
          .order('started_at', { ascending: false })
      ];

      const shouldFetchProfile = isFull || !dbUser;
      const shouldFetchCats = isFull || !providerCategory;
      const shouldFetchWallet = isFull || !wallet;

      if (shouldFetchProfile) {
        promises.push(
          supabase
            .from('users')
            .select('*')
            .eq('id', user.id)
            .maybeSingle()
        );
      }
      if (shouldFetchCats) {
        promises.push(
          supabase
            .from('service_categories')
            .select('*')
        );
      }
      if (shouldFetchWallet) {
        promises.push(
          supabase
            .from('wallets')
            .select('*')
            .eq('provider_id', user.id)
            .maybeSingle()
        );
      }

      const results = await Promise.all(promises);

      const acceptsRes = results[0];
      const reqsRes = results[1];
      const ordersRes = results[2];

      let idx = 3;
      let userProfile = dbUser;
      if (shouldFetchProfile) {
        userProfile = results[idx]?.data;
        if (userProfile) {
          setDbUser(userProfile);
        }
        idx++;
      }

      let cats = null;
      if (shouldFetchCats) {
        cats = results[idx]?.data;
        idx++;
      }

      if (cats && userProfile) {
        const matched = cats.find((c: any) => c.name.toLowerCase() === (userProfile.service_category || 'cleaning').toLowerCase());
        const categoryObj = matched || cats.find((c: any) => c.name.toLowerCase() === 'cleaning');
        setProviderCategory(categoryObj);
      }

      if (shouldFetchWallet) {
        const wlt = results[idx]?.data;
        if (wlt) {
          setWallet(wlt);

          // Fetch Wallet Transactions
          const { data: txns } = await supabase
            .from('wallet_transactions')
            .select('*')
            .eq('wallet_id', wlt.id)
            .order('created_at', { ascending: false });
          setTransactions(txns || []);
        }
        idx++;
      }

      const accepts = acceptsRes.data;
      const acceptedIds = accepts?.filter((a: any) => a.status === 'ACCEPTED').map((a: any) => a.request_id) || [];
      const rejectedIds = accepts?.filter((a: any) => a.status === 'REJECTED').map((a: any) => a.request_id) || [];
      setAcceptedRequestsIds(acceptedIds);

      const reqs = reqsRes.data;
      if (reqs) {
        // Filter out rejected ones and those outside the radial dispatch limits
        const filteredReqs = reqs.filter((r: any) => {
          if (rejectedIds.includes(r.id)) return false;
          
          const elapsedSeconds = (getSyncedNow() - new Date(r.created_at || new Date()).getTime()) / 1000;
          
          // 1. Hide requests older than 5 minutes (300 seconds)
          if (elapsedSeconds > 300) return false;
          
          // 2. Radial dispatch logic: <= 10s is 1km, <= 20s is 5km, > 20s is 500km (unlimited for testing)
          let limit = 5.0;
          if (elapsedSeconds <= 10) {
            limit = 1.0;
          } else if (elapsedSeconds <= 20) {
            limit = 5.0;
          } else {
            limit = 500.0; // Unlimited for cross-city testing
          }
          
          // If request has coordinates, calculate distance
          if (r.latitude !== undefined && r.longitude !== undefined && providerLat && providerLng) {
            const dist = getDistanceKm(providerLat, providerLng, r.latitude, r.longitude);
            return dist <= limit;
          }
          return true; // fallback
        });
        
        // Check for new requests to trigger notification toast and audio alert
        const currentIds = filteredReqs.map((r: any) => r.id);
        const prevIds = prevRequestIdsRef.current;
        const newReqs = filteredReqs.filter((r: any) => !prevIds.includes(r.id));
        
        if (newReqs.length > 0 && prevIds.length > 0) {
          try {
            const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-84.wav');
            audio.volume = 0.5;
            audio.play().catch(e => console.log('Audio playback blocked by browser policy.'));
          } catch (e) {}
          
          newReqs.forEach((req: any) => {
            toastSuccess(`New nearby task: ${req.category?.name || 'Service Requested'} (₹${req.budget || ''})`);
          });

          // Schedule local notifications for background/system integration
          try {
            LocalNotifications.schedule({
              notifications: newReqs.map((req: any, index: number) => ({
                title: `🛠️ New Service Request Nearby!`,
                body: `${req.category?.name || 'Helper Request'} in ${req.city || 'your area'} (₹${req.budget || 'Open Budget'})`,
                id: Math.floor(Math.random() * 1000000) + index,
                schedule: { at: new Date(Date.now() + 100) },
                sound: 'beep.wav'
              }))
            });
          } catch (err) {
            console.warn('Capacitor LocalNotifications schedule bypassed:', err);
          }
        }
        
        prevRequestIdsRef.current = currentIds;
        setNearbyRequests(filteredReqs);
      }

      setAssignedOrders(ordersRes.data || []);
    } catch (err) {
      console.error('Error fetching provider dashboard data:', err);
    }
  };

  // Provider Accept Request
  const handleAcceptRequest = async (requestId: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/orders/accept-by-provider', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('qf_token')}`
        },
        body: JSON.stringify({ requestId })
      });
      const data = await res.json();

      if (res.ok) {
        toastSuccess('Match locked! Job assigned to you. Go to Assigned tab.');
        // Set tab to assigned instantly
        setActiveTab('assigned');
        setNearbyRequests(prev => prev.filter(r => r.id !== requestId));
        fetchProviderData();
      } else {
        toastError(data.error || 'Failed to accept request.');
      }
    } catch (err: any) {
      toastError(err.message || 'Failed to accept request.');
    } finally {
      setLoading(false);
    }
  };

  // Provider Reject Request (hide it from dashboard)
  const handleRejectRequest = async (requestId: string) => {
    setLoading(true);
    try {
      const { error } = await supabase
        .from('provider_accepts')
        .upsert(
          {
            request_id: requestId,
            provider_id: user?.id,
            status: 'REJECTED',
            created_at: new Date().toISOString(),
          },
          { onConflict: 'request_id,provider_id' }
        );

      if (error) throw error;

      toastSuccess('Request hidden.');
      setNearbyRequests(prev => prev.filter(r => r.id !== requestId));
      fetchProviderData();
    } catch (err: any) {
      toastError(err.message || 'Failed to reject request.');
    } finally {
      setLoading(false);
    }
  };

  // Provider Withdraw Acceptance
  const handleWithdrawAcceptance = async (requestId: string) => {
    setLoading(true);
    try {
      const { error } = await supabase
        .from('provider_accepts')
        .delete()
        .eq('request_id', requestId)
        .eq('provider_id', user?.id);

      if (error) throw error;

      toastSuccess('Acceptance withdrawn.');
      fetchProviderData();
    } catch (err: any) {
      toastError(err.message || 'Failed to withdraw acceptance.');
    } finally {
      setLoading(false);
    }
  };

  // Start Work Action
  const handleStartWork = async (orderId: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/orders/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('qf_token')}`
        },
        body: JSON.stringify({ orderId, action: 'start' })
      });
      const data = await res.json();

      if (res.ok) {
        toastSuccess('Order started successfully! Customer notified.');
        fetchProviderData();
      } else {
        toastError(data.error || 'Failed to start order.');
      }
    } catch (err: any) {
      toastError(err.message || 'An error occurred.');
    } finally {
      setLoading(false);
    }
  };



  // Mark Completed Action
  const handleMarkCompleted = async (orderId: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/orders/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('qf_token')}`
        },
        body: JSON.stringify({ orderId, action: 'complete' })
      });
      const data = await res.json();

      if (res.ok) {
        toastSuccess('Job marked complete! Customer has 12 hours to confirm.');
        fetchProviderData();
      } else {
        toastError(data.error || 'Failed to mark job complete.');
      }
    } catch (err: any) {
      toastError(err.message || 'An error occurred.');
    } finally {
      setLoading(false);
    }
  };

  // Find the first request that is within the 10-second exclusive popup window (<= 1.0 km) and not accepted/rejected/dismissed
  const activeIncomingRequest = nearbyRequests.find(req => {
    if (acceptedRequestsIds.includes(req.id)) return false;
    if (dismissedPopups.includes(req.id)) return false;

    // Check if within 10 seconds window
    const elapsedSeconds = (getSyncedNow() - new Date(req.created_at || new Date()).getTime()) / 1000;
    if (elapsedSeconds > 10) return false;

    // Check if within 1.0 km
    if (req.latitude !== undefined && req.longitude !== undefined && providerLat && providerLng) {
      const dist = getDistanceKm(providerLat, providerLng, req.latitude, req.longitude);
      return dist <= 1.0;
    }
    return true;
  });

  // Other pending requests in the list that will stack below the active popup
  const otherPendingRequests = nearbyRequests.filter(req => {
    if (activeIncomingRequest && req.id === activeIncomingRequest.id) return false;
    if (acceptedRequestsIds.includes(req.id)) return false;
    if (dismissedPopups.includes(req.id)) return false;

    const elapsedSeconds = (getSyncedNow() - new Date(req.created_at || new Date()).getTime()) / 1000;
    
    // 1. Hide requests older than 5 minutes
    if (elapsedSeconds > 300) return false;

    // 2. Radial dispatch logic: <= 10s is 1km, <= 20s is 5km, > 20s is 500km (unlimited for testing)
    let limit = 5.0;
    if (elapsedSeconds <= 10) {
      limit = 1.0;
    } else if (elapsedSeconds <= 20) {
      limit = 5.0;
    } else {
      limit = 500.0;
    }

    if (req.latitude !== undefined && req.longitude !== undefined && providerLat && providerLng) {
      const dist = getDistanceKm(providerLat, providerLng, req.latitude, req.longitude);
      return dist <= limit;
    }
    return true;
  });

  // Auto-dismiss popup if 10-second accept window expires
  useEffect(() => {
    if (activeIncomingRequest) {
      const elapsedSeconds = (getSyncedNow() - new Date(activeIncomingRequest.created_at || new Date()).getTime()) / 1000;
      if (elapsedSeconds > 10) {
        setDismissedPopups(prev => {
          if (prev.includes(activeIncomingRequest.id)) return prev;
          return [...prev, activeIncomingRequest.id];
        });
      }
    }
  }, [activeIncomingRequest, timeTick]);

  const isKycVerified = 
    (dbUser?.kyc_status === 'verified' || dbUser?.kycStatus === 'verified') ||
    (user?.kyc_status === 'verified' || user?.kycStatus === 'verified');

  if (authLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background pb-20 sm:pb-0">
      <Navbar />

      <div className="bg-gradient-to-r from-primary/5 to-secondary/5 border-b border-border/80 py-3 px-4 text-center text-xs flex justify-center items-center gap-2.5 shadow-sm">
        <span className="text-muted-foreground font-bold">Need to book a service for yourself?</span>
        <Button 
          type="button"
          variant="outline"
          size="sm"
          onClick={() => router.push('/customer')}
          className="h-7 text-xs font-bold rounded-lg border-primary/30 text-primary hover:bg-primary/5"
        >
          Switch to Customer Mode &rarr;
        </Button>
      </div>

      <main className="mx-auto flex-1 w-full max-w-7xl px-4 py-8 md:px-8">
          <div>
            <div className="flex items-center gap-2">
              <button 
                type="button"
                onClick={() => router.push('/')} 
                className="p-2 -ml-2 rounded-full hover:bg-muted text-foreground transition-all shrink-0"
                aria-label="Go Back"
              >
                <ArrowLeft className="h-6 w-6" />
              </button>
              <h1 className="text-3xl font-black text-foreground flex items-center gap-2.5">
                Provider Hub
                {dbUser && getBadgeDetails(dbUser.completed_orders_count || 0) && (
                  (() => {
                    const badge = getBadgeDetails(dbUser.completed_orders_count || 0);
                    return (
                      <span className={`inline-flex items-center text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${badge?.color}`}>
                        {badge?.label} Badge
                      </span>
                    );
                  })()
                )}
              </h1>
            </div>
            <p className="text-muted-foreground text-sm mt-1">Browse jobs nearby, accept matches, and track your wallet earnings.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button 
              variant={activeTab === 'nearby' ? 'default' : 'outline'} 
              onClick={() => setActiveTab('nearby')}
              className="rounded-xl font-bold"
            >
              {t('nearbyTasks')}
            </Button>
            <Button 
              variant={activeTab === 'assigned' ? 'default' : 'outline'} 
              onClick={() => setActiveTab('assigned')}
              className="rounded-xl font-bold"
            >
              {t('assignedOrders')} ({assignedOrders.filter(o => o.status !== 'COMPLETED' && o.status !== 'AUTOCOMPLETED' && o.status !== 'CANCELLED').length})
            </Button>
          </div>

        {!isKycVerified && (
          <div className="mt-6 bg-red-500/10 border border-red-500/25 p-4 rounded-2xl flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
            <div className="flex-1">
              <h4 className="text-sm font-bold text-red-500">Aadhaar KYC Verification Required</h4>
              <p className="text-xs text-muted-foreground mt-0.5 leading-normal">
                To accept local service requests, you must complete your identity verification. Please go to the Account page to complete your Aadhaar card validation.
              </p>
              <Link href="/account">
                <Button size="sm" className="mt-3 rounded-lg bg-red-600 hover:bg-red-600/90 text-white font-bold text-xs h-8">
                  Go to Account & Verify
                </Button>
              </Link>
            </div>
          </div>
        )}

        {activeTab === 'nearby' && (
          // Nearby Requests list
          <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-4">
              <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-primary" />
                {t('nearbyTasks')} ({nearbyRequests.length})
              </h3>
            </div>

            {nearbyRequests.length === 0 ? (
              <Card className="border-border bg-card p-12 text-center text-muted-foreground">
                <p className="text-sm">{t('noNearbyTasks')}</p>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {nearbyRequests.map((req) => {
                  const isAccepted = acceptedRequestsIds.includes(req.id);
                  return (
                    <Card key={req.id} className="border-border bg-card flex flex-col justify-between">
                      <CardHeader className="p-5">
                        <div className="flex justify-between items-start">
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-lg bg-primary/10 text-primary border border-primary/20">
                            {req.category?.name}
                          </span>
                          <span className="text-xs text-muted-foreground">{formatDate(req.created_at)}</span>
                        </div>
                        <CardTitle className="text-base font-bold mt-3 leading-snug line-clamp-2">{req.description}</CardTitle>
                        <CardDescription className="flex flex-wrap items-center gap-1 mt-1.5">
                          <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                          <span>{req.area}, {req.city}</span>
                          <span className="text-muted-foreground font-semibold text-xs bg-muted border border-border px-1.5 py-0.5 rounded-md">Approximate Location</span>
                        </CardDescription>
                        {req.latitude !== undefined && req.longitude !== undefined && providerLat && providerLng && (
                          <div className="mt-2.5 flex items-center gap-1.5 text-xs text-muted-foreground font-semibold">
                            <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                            <span>Distance: {getDistanceKm(providerLat, providerLng, req.latitude, req.longitude).toFixed(2)} km away</span>
                          </div>
                        )}
                      </CardHeader>
                      <CardContent className="p-5 pt-0">
                        {/* Budget Info */}
                        <div className="flex justify-between items-center border-t border-border pt-4 mt-2">
                          <div>
                            <span className="text-[10px] text-muted-foreground uppercase block font-bold">Estimated Budget</span>
                            <span className="text-base font-bold text-foreground">
                              {req.budget ? formatCurrency(req.budget) : 'Open Budget'}
                            </span>
                          </div>
                        </div>

                        {/* Request images */}
                        {req.request_images && req.request_images.length > 0 && (
                          <div className="flex gap-1.5 mt-4">
                            {req.request_images.map((img: any, i: number) => (
                              <img
                                key={i}
                                src={img.image_url}
                                alt="reference"
                                className="h-12 w-12 rounded-lg object-cover border border-border cursor-zoom-in shrink-0 hover:scale-105 transition-transform"
                                onClick={() => setPreviewImage(img.image_url)}
                              />
                            ))}
                          </div>
                        )}
                      </CardContent>
                      <CardFooter className="p-5 border-t border-border bg-muted/10 flex flex-col sm:flex-row gap-3">
                        <Button
                          variant="outline"
                          className="w-full sm:w-20 rounded-xl text-muted-foreground hover:bg-muted font-bold h-11"
                          onClick={() => handleRejectRequest(req.id)}
                          disabled={loading}
                        >
                          {t('declineBtn')}
                        </Button>
                        <div className="flex-1 w-full">
                          {isKycVerified ? (
                            <SwipeButton
                              text="Swipe to Accept"
                              onSwipeComplete={() => handleAcceptRequest(req.id)}
                            />
                          ) : (
                            <Button
                              className="w-full rounded-xl bg-muted text-muted-foreground border border-border font-bold h-11 cursor-not-allowed flex items-center justify-center gap-1.5"
                              disabled
                            >
                              🔒 KYC Verification Required
                            </Button>
                          )}
                        </div>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'assigned' && (() => {
          const activeOrders = assignedOrders.filter(o => o.status === 'SELECTED' || o.status === 'IN_PROGRESS');
          const completedOrders = assignedOrders.filter(o => o.status === 'COMPLETED' || o.status === 'AUTOCOMPLETED' || o.status === 'CANCELLED');

          return (
            // Assigned/Ongoing Jobs
            <div className="space-y-8" id="assigned-jobs">
              {/* Active Jobs Section */}
              <div className="space-y-4">
                <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                  <Briefcase className="h-5 w-5 text-secondary" />
                  Active Assigned Jobs ({activeOrders.length})
                </h3>

                {activeOrders.length === 0 ? (
                  <Card className="border-border bg-card p-12 text-center text-muted-foreground">
                    <p className="text-sm">No active ongoing jobs. Accept nearby requests to match with customers.</p>
                  </Card>
                ) : (
                  <div className="space-y-6">
                    {activeOrders.map((order) => {
                      const coords = getInterpolatedCoordinates(order);

                      const budgetVal = order.request?.budget || 0;
                      const platformCommission = Math.round(budgetVal * 0.10);
                      const netEarnings = budgetVal - platformCommission;

                      return (
                        <Card key={order.id} className="border-border bg-card overflow-hidden">
                          {/* Header bar */}
                          <div className="bg-muted/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border">
                            <div>
                              <span className="text-xs font-bold uppercase text-muted-foreground block">Order Status</span>
                              <span className={`text-xs font-black px-2 py-0.5 rounded-lg border ${
                                order.status === 'SELECTED' ? 'bg-blue-500/10 text-blue-500 border-blue-500/20' :
                                order.status === 'IN_PROGRESS' ? 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20' :
                                order.status === 'COMPLETED' ? 'bg-green-500/10 text-green-500 border-green-500/20' :
                                order.status === 'AUTOCOMPLETED' ? 'bg-teal-500/10 text-teal-500 border-teal-500/20' :
                                'bg-red-500/10 text-red-500 border-red-500/20'
                              }`}>
                                {order.status}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2 w-full sm:w-auto mt-2 sm:mt-0">
                              {/* Chat Link */}
                              <Link href={`/chat/${order.id}`}>
                                <Button size="sm" variant="outline" className="rounded-lg border-border text-foreground hover:bg-muted font-bold flex items-center gap-1.5">
                                  <MessageSquare className="h-4 w-4 text-primary" />
                                  Customer Chat
                                </Button>
                              </Link>

                              {/* Start Work button */}
                              {order.status === 'SELECTED' && (
                                <Button 
                                  size="sm" 
                                  className="rounded-lg bg-primary text-white hover:bg-primary/95 font-bold"
                                  onClick={() => handleStartWork(order.id)}
                                >
                                  Start Work
                                </Button>
                              )}

                              {/* Mark complete button */}
                              {order.status === 'IN_PROGRESS' && (
                                <Button 
                                  size="sm" 
                                  className="rounded-lg bg-green-500 text-white hover:bg-green-600 font-bold"
                                  onClick={() => handleMarkCompleted(order.id)}
                                >
                                  Mark Work Completed
                                </Button>
                              )}
                            </div>
                          </div>

                          {/* Swiggy Style Active Order tracker */}
                          <div className="p-5 space-y-4">
                            {/* Map Visualizer */}
                            <div className="relative">
                              {coords.hasCoords ? (
                                <LeafletMap
                                  providerLat={coords.lat!}
                                  providerLng={coords.lng!}
                                  customerLat={coords.custLat!}
                                  customerLng={coords.custLng!}
                                  orderId={order.id}
                                />
                              ) : (
                                <div className="h-48 rounded-2xl bg-muted/30 border border-border flex flex-col items-center justify-center gap-2">
                                  <MapPin className="h-8 w-8 text-muted-foreground animate-pulse" />
                                  <p className="text-xs text-muted-foreground font-semibold">Waiting for real GPS location...</p>
                                  <p className="text-[10px] text-muted-foreground/60">Location allow karso etle map dekhashе</p>
                                </div>
                              )}
                              {/* Floating ETA Label Overlay */}
                              <div className="absolute top-4 left-4 bg-black text-white px-3 py-1.5 rounded-lg text-xs font-black shadow-md z-[999] flex items-center gap-1.5 animate-pulse">
                                <span className="w-2 h-2 rounded-full bg-green-500" />
                                {!coords.hasCoords ? 'Waiting for GPS...' : coords.etaMin > 0 ? `${coords.etaMin} mins away` : 'Arrived!'}
                              </div>
                            </div>



                            {/* QuickFix style customer & item details sheet */}
                            <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-sm text-left">
                              
                              {/* Card Header */}
                              <div className="p-4 border-b border-border bg-muted/20 flex justify-between items-center">
                                <div>
                                  <h4 className="text-base font-black text-foreground">QuickFix Assigned Task</h4>
                                  <p className="text-[10px] text-muted-foreground font-semibold mt-0.5">Category: {order.request?.category?.name || 'Service Task'}</p>
                                </div>
                                <span className="text-[10px] font-black bg-primary/10 text-primary border border-primary/20 px-2.5 py-1 rounded-full">
                                  Ongoing Match
                                </span>
                              </div>

                              {/* Details items list */}
                              <div className="p-4 space-y-4">
                                <div className="flex items-start justify-between">
                                  <div className="flex gap-2.5 items-start">
                                    {/* Service Icon */}
                                    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                                      <Wrench className="h-4 w-4 text-primary" />
                                    </div>
                                    <div>
                                      <span className="text-sm font-black text-foreground block">
                                        Service Type: {order.request?.category?.name || 'Service Task'}
                                      </span>
                                      <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed font-semibold">
                                        {order.request?.description}
                                      </p>
                                      
                                      {/* Real photos uploaded by customer (NO DUMMY) */}
                                      {order.request?.request_images && order.request.request_images.length > 0 && (
                                        <div className="flex gap-1.5 mt-2.5">
                                          {order.request.request_images.map((img: any, i: number) => (
                                            <img 
                                              key={i} 
                                              src={img.image_url} 
                                              alt="reference photo" 
                                              className="h-14 w-14 rounded-lg object-cover border border-border cursor-zoom-in shrink-0 hover:scale-105 transition-transform"
                                              onClick={() => setPreviewImage(img.image_url)}
                                            />
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-sm font-bold text-foreground">
                                    {order.request?.budget ? formatCurrency(order.request.budget) : 'Open Budget'}
                                  </span>
                                </div>

                                <div className="h-[1px] bg-border/50" />

                                {/* Progress details list */}
                                <div className="space-y-3.5 text-xs font-semibold text-muted-foreground">
                                  <div className="flex items-start gap-2.5">
                                    <Clock className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
                                    <div>
                                      <span className="text-foreground font-black block">Arrival Status</span>
                                      <span className="text-[10px] text-muted-foreground block mt-0.5">
                                        {!coords.hasCoords ? 'Waiting for GPS...' :
                                         coords.etaMin > 2 ? 'Driving toward customer location...' :
                                         coords.etaMin > 0 ? 'Arriving at customer street now...' :
                                         'Arrived at destination!'}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-start gap-2.5">
                                    <MapPin className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                                    <div>
                                      <span className="text-foreground font-black block">Customer Service Location</span>
                                      <span className="text-[10px] text-muted-foreground block mt-0.5">
                                        {order.request?.area}, {order.request?.city}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-start gap-2.5">
                                    <Phone className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
                                    <div>
                                      <span className="text-foreground font-black block">Customer Details</span>
                                      <span className="text-[10px] text-muted-foreground block mt-0.5 select-all flex items-center gap-2">
                                        <span>Name: {order.customer?.full_name} | Mobile: {order.customer?.mobile_number}</span>
                                        <a href={`tel:${order.customer?.mobile_number}`} className="text-green-600 hover:text-green-700 underline font-bold inline-flex items-center gap-0.5 shrink-0">Call 📞</a>
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-start gap-2.5">
                                    <svg className="h-4 w-4 text-purple-500 shrink-0 mt-0.5 fill-current" viewBox="0 0 24 24">
                                      <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/>
                                    </svg>
                                    <div>
                                      <span className="text-foreground font-black block">Service Pricing Breakdown</span>
                                      <span className="text-[10px] text-muted-foreground block mt-0.5">
                                        Total Budget: {formatCurrency(budgetVal)} | Net Payout (90%): <strong>{formatCurrency(netEarnings)}</strong> (Commission Deducted)
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Job History Section */}
              <div className="space-y-4 pt-6 border-t border-border">
                <button 
                  onClick={() => setIsHistoryExpanded(!isHistoryExpanded)}
                  className="w-full flex items-center justify-between py-2 text-left focus:outline-none hover:opacity-85 transition-opacity"
                >
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <History className="h-5 w-5 text-muted-foreground" />
                    Job History ({completedOrders.length})
                  </h3>
                  <div className="text-muted-foreground">
                    {isHistoryExpanded ? (
                      <ChevronUp className="h-5 w-5" />
                    ) : (
                      <ChevronDown className="h-5 w-5" />
                    )}
                  </div>
                </button>

                {isHistoryExpanded && (
                  completedOrders.length === 0 ? (
                    <Card className="border-border bg-card p-8 text-center text-muted-foreground">
                      <p className="text-sm">No completed or cancelled jobs found.</p>
                    </Card>
                  ) : (
                    <div className="space-y-4">
                      {completedOrders.map((order) => {
                        return (
                          <Card key={order.id} className="border-border bg-card overflow-hidden">
                            {/* Header bar */}
                            <div className="bg-muted/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border">
                              <div>
                                <span className="text-xs font-bold uppercase text-muted-foreground block">Order Status</span>
                                <span className={`text-xs font-black px-2 py-0.5 rounded-lg border ${
                                  order.status === 'SELECTED' ? 'bg-blue-500/10 text-blue-500 border-blue-500/20' :
                                  order.status === 'IN_PROGRESS' ? 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20' :
                                  order.status === 'COMPLETED' ? 'bg-green-500/10 text-green-500 border-green-500/20' :
                                  order.status === 'AUTOCOMPLETED' ? 'bg-teal-500/10 text-teal-500 border-teal-500/20' :
                                  'bg-red-500/10 text-red-500 border-red-500/20'
                                }`}>
                                  {order.status}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-2 w-full sm:w-auto mt-2 sm:mt-0">
                                {/* Chat Link */}
                                <Link href={`/chat/${order.id}`}>
                                  <Button size="sm" variant="outline" className="rounded-lg border-border text-foreground hover:bg-muted font-bold flex items-center gap-1.5">
                                    <MessageSquare className="h-4 w-4 text-primary" />
                                    Customer Chat
                                  </Button>
                                </Link>
                              </div>
                            </div>

                            {/* Simple details for completed/cancelled orders */}
                            <div className="p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                              <div className="flex items-center gap-4">
                                <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center font-bold text-primary text-base border border-primary/20">
                                  {(order.customer?.full_name || 'QF').slice(0, 2).toUpperCase()}
                                </div>
                                <div>
                                  <h4 className="text-base font-bold text-foreground">{order.customer?.full_name}</h4>
                                  <div className="flex flex-col gap-0.5 text-xs text-muted-foreground mt-0.5">
                                    <span className="flex items-center gap-1">
                                      <Phone className="h-3 w-3 text-green-500" />
                                      Phone: <span className="font-bold text-green-600 select-all">{order.customer?.mobile_number}</span>
                                    </span>
                                    <span className="flex items-center gap-1">
                                      <MapPin className="h-3 w-3 text-primary" />
                                      Address: <span className="font-semibold text-foreground select-all">{order.request?.area}, {order.request?.city}</span>
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="max-w-md">
                                <span className="text-xs font-bold uppercase text-muted-foreground block">Job description</span>
                                <p className="text-sm font-medium text-foreground mt-0.5">{order.request?.description}</p>
                                {order.request?.budget && (
                                  <span className="text-sm font-bold text-primary mt-1 block">
                                    Budget: {formatCurrency(order.request.budget)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )
                )}
              </div>
            </div>
          );
        })()}


      </main>

      <BottomNav />

      {/* FULL-SCREEN INCOMING REQUEST POPUP OVERLAY */}
      {activeIncomingRequest && (() => {
        const elapsed = (getSyncedNow() - new Date(activeIncomingRequest.created_at || new Date()).getTime()) / 1000;
        const remainingTime = Math.max(0, Math.ceil(10 - elapsed));
        const distanceVal = activeIncomingRequest.latitude !== undefined && activeIncomingRequest.longitude !== undefined && providerLat && providerLng
          ? getDistanceKm(providerLat, providerLng, activeIncomingRequest.latitude, activeIncomingRequest.longitude)
          : 0.8;

        return (
          <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fade-in">
            {/* Top Bar matching Swiggy partner layout */}
            <div className="flex items-center justify-between w-full max-w-sm mb-3 px-1 text-white">
              <span className="text-sm font-black tracking-wide">
                {otherPendingRequests.length + 1} Order{otherPendingRequests.length >= 1 ? 's' : ''}
              </span>
              <span className="bg-[#12b76a] text-white text-xs font-black px-3 py-1 rounded-full flex items-center gap-1.5 shadow-sm">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                ON 🔊
              </span>
            </div>

            {/* Active Acceptance Card with Green Border */}
            <div className="bg-card w-full max-w-sm rounded-[28px] overflow-hidden shadow-2xl flex flex-col p-5 space-y-4 border-2 border-[#12b76a] relative animate-scale-up text-left">
              {/* Top Row: Price & Ticking Timer */}
              <div className="flex justify-between items-center">
                <span className="text-3xl font-black text-foreground tracking-tight">
                  {activeIncomingRequest.budget ? formatCurrency(activeIncomingRequest.budget) : 'Open'}
                </span>
                
                {/* 10s Countdown Timer Badge */}
                <span className={`px-2.5 py-1 rounded-full text-xs font-black flex items-center gap-1 border animate-pulse ${
                  remainingTime <= 3
                    ? 'bg-red-500/10 border-red-500/30 text-red-500'
                    : 'bg-primary/10 border-primary/30 text-primary'
                }`}>
                  ⏱️ {remainingTime}s
                </span>
              </div>

              {/* Category Tag */}
              <div>
                <span className="text-xs font-black px-2.5 py-1 rounded-lg bg-primary/10 text-primary border border-primary/20">
                  {activeIncomingRequest.category?.name}
                </span>
              </div>

              {/* Route Pin Timeline (Swiggy layout style) */}
              <div className="flex gap-3 mt-1">
                {/* Vertical route line */}
                <div className="flex flex-col items-center shrink-0 mt-1">
                  <div className="w-3 h-3 rounded-full bg-black border border-white" />
                  <div className="w-[2px] flex-1 bg-dashed border-l-2 border-dashed border-muted-foreground/30 my-1 min-h-[45px]" />
                  <div className="w-3 h-3 border-t-4 border-x-4 border-x-transparent border-t-black" />
                </div>
                {/* Route details */}
                <div className="flex flex-col justify-between flex-1 text-xs font-semibold text-muted-foreground space-y-3">
                  <div>
                    <span className="text-foreground font-black block">Start Point ({distanceVal.toFixed(1)} km)</span>
                    <span className="text-[10px] text-muted-foreground block mt-0.5">My Location ({dbUser?.city || 'Bhavnagar'})</span>
                  </div>
                  <div>
                    <span className="text-foreground font-black block">Customer Destination</span>
                    <span className="text-[10px] text-muted-foreground block mt-0.5 select-all leading-relaxed">
                      {activeIncomingRequest.area}, {activeIncomingRequest.city}
                    </span>
                  </div>
                </div>
              </div>

              {/* Description */}
              <div className="bg-muted/40 p-3 rounded-xl border border-border/40">
                <span className="text-[9px] font-bold text-muted-foreground uppercase block">Task Description</span>
                <p className="text-xs font-semibold text-muted-foreground mt-0.5 line-clamp-3 leading-relaxed">
                  {activeIncomingRequest.description}
                </p>
              </div>

              {/* Customer uploaded real photo (NO DUMMY IMAGE) */}
              {activeIncomingRequest.request_images && activeIncomingRequest.request_images.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[9px] font-bold text-muted-foreground uppercase block">Customer Uploaded Photo</span>
                  <div className="flex gap-2 overflow-x-auto pb-1 mt-1">
                    {activeIncomingRequest.request_images.map((img: any, i: number) => (
                      <img
                        key={i}
                        src={img.image_url}
                        alt="Customer Reference"
                        className="h-28 w-28 rounded-xl object-cover border border-border shrink-0 cursor-zoom-in hover:scale-105 transition-transform"
                        onClick={() => setPreviewImage(img.image_url)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Buttons: Circular Close (Decline) & Accept */}
              <div className="flex items-center gap-3 pt-2">
                {/* Circular decline button (X) */}
                <button
                  type="button"
                  onClick={() => setDismissedPopups(prev => [...prev, activeIncomingRequest.id])}
                  className="w-12 h-12 rounded-full border border-border bg-card flex items-center justify-center text-muted-foreground hover:text-red-500 hover:border-red-500/30 hover:bg-red-500/5 active:scale-95 shadow-md transition-all shrink-0 animate-scale-up"
                  title="Decline request"
                >
                  <svg className="w-5 h-5 stroke-current" fill="none" viewBox="0 0 24 24" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>

                {/* Accept button */}
                <Button
                  type="button"
                  onClick={() => handleAcceptRequest(activeIncomingRequest.id)}
                  className="flex-1 bg-[#ffcc00] hover:bg-[#ffcc00]/90 active:bg-[#ffb700] text-black font-black text-base h-12 rounded-2xl border-none shadow-md transition-all active:scale-[0.98]"
                  disabled={loading}
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin mx-auto" /> : 'Accept'}
                </Button>
              </div>
            </div>

            {/* Stacked Collapsed Secondary Cards Underneath */}
            {otherPendingRequests.length > 0 && (
              <div className="relative w-full max-w-sm -mt-2.5 z-10 transition-all duration-300">
                {otherPendingRequests.slice(0, 2).map((otherReq, idx) => (
                  <div
                    key={otherReq.id}
                    className="bg-card/75 border border-border border-t-0 rounded-[24px] p-4 shadow-md text-left flex justify-between items-center opacity-40 select-none pointer-events-none transform"
                    style={{
                      marginTop: '-8px',
                      transform: `scale(${1 - (idx + 1) * 0.05})`,
                      zIndex: -idx,
                    }}
                  >
                    <div>
                      <span className="text-sm font-bold text-foreground">₹{otherReq.budget || 'Open'}</span>
                      <span className="text-[10px] text-muted-foreground block mt-0.5 truncate max-w-[200px]">{otherReq.description}</span>
                    </div>
                    <span className="text-[10px] bg-muted px-2 py-0.5 rounded font-black border border-border">Pending</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Premium Image Preview Lightbox Overlay */}
      {previewImage && (
        <div 
          className="fixed inset-0 z-[100000] flex flex-col items-center justify-center bg-black/95 backdrop-blur-md p-4"
          onClick={() => setPreviewImage(null)}
        >
          <button 
            type="button" 
            className="absolute top-4 right-4 rounded-full p-2 bg-white/10 hover:bg-white/20 text-white transition-colors"
            onClick={() => setPreviewImage(null)}
            aria-label="Close"
          >
            <XCircle className="h-7 w-7" />
          </button>
          
          <div 
            className="relative w-full max-w-4xl max-h-[80vh] flex items-center justify-center p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <img 
              src={previewImage} 
              alt="Enlarged reference preview" 
              className="max-w-full max-h-[75vh] object-contain rounded-2xl border border-white/10 shadow-2xl"
            />
          </div>
          
          <div className="mt-4">
            <Button 
              type="button" 
              variant="outline" 
              className="rounded-xl border-white/20 bg-white/10 text-white hover:bg-white/20 font-bold hover:text-white"
              onClick={() => setPreviewImage(null)}
            >
              Close Preview
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
