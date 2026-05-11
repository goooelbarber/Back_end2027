import { useEffect, useMemo, useRef, useState } from "react";
import {
  DirectionsRenderer,
  GoogleMap,
  Marker,
  OverlayView,
} from "@react-google-maps/api";
import {
  CheckCircle2,
  Clock3,
  MapPinned,
  Navigation,
  Route,
  ShieldAlert,
  UserRound,
  XCircle,
} from "lucide-react";

import {
  isEmergency,
  orderStatus,
  statusLabels,
} from "../utils/orderHelpers";

const mapContainerStyle = {
  width: "100%",
  height: "100%",
  borderRadius: "24px",
};

const darkMapStyle = [
  { elementType: "geometry", stylers: [{ color: "#0b1220" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#cbd5e1" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#020617" }] },
  {
    featureType: "road",
    elementType: "geometry",
    stylers: [{ color: "#1e293b" }],
  },
  {
    featureType: "road",
    elementType: "geometry.stroke",
    stylers: [{ color: "#334155" }],
  },
  {
    featureType: "road.highway",
    elementType: "geometry",
    stylers: [{ color: "#2563eb" }],
  },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0f172a" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];

const FINISHED_STATUSES = [
  "arrived",
  "completed",
  "canceled",
  "cancelled",
  "وصل",
  "مكتمل",
  "ملغي",
];

function safePosition(position) {
  if (!position) return null;

  const lat = Number(position.lat);
  const lng = Number(position.lng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;

  return { lat, lng };
}

function metersBetween(firstPosition, secondPosition) {
  const first = safePosition(firstPosition);
  const second = safePosition(secondPosition);

  if (!first || !second || !window.google) return Infinity;

  if (window.google.maps.geometry?.spherical) {
    return window.google.maps.geometry.spherical.computeDistanceBetween(
      new window.google.maps.LatLng(first.lat, first.lng),
      new window.google.maps.LatLng(second.lat, second.lng)
    );
  }

  return (
    Math.sqrt(
      Math.pow(first.lat - second.lat, 2) +
        Math.pow(first.lng - second.lng, 2)
    ) * 111000
  );
}

function MarkerBubble({ position, type, title, subtitle, emergency }) {
  const safe = safePosition(position);
  if (!safe) return null;

  return (
    <OverlayView position={safe} mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET}>
      <div className={`map-marker-bubble ${type} ${emergency ? "emergency" : ""}`}>
        <div className="map-marker-icon">
          {type === "customer" ? (
            emergency ? (
              <ShieldAlert size={18} />
            ) : (
              <UserRound size={18} />
            )
          ) : (
            <Navigation size={18} />
          )}
        </div>

        <div className="map-marker-text">
          <b>{title}</b>
          <span>{subtitle}</span>
        </div>
      </div>
    </OverlayView>
  );
}

function getTrackingTitle({ trackingFinished, status, emergency }) {
  if (trackingFinished) {
    return statusLabels[status] || "تم إنهاء التتبع";
  }

  if (emergency) {
    return "مسار بلاغ طارئ";
  }

  return "مسار الفني إلى العميل";
}

function getTrackingDescription({
  trackingFinished,
  routeInfo,
  routeStatus,
  technician,
}) {
  if (trackingFinished) {
    return "تم إيقاف التتبع المباشر لهذا الطلب.";
  }

  if (routeInfo) {
    return `${routeInfo.distance} • ${routeInfo.duration}`;
  }

  if (technician) {
    return routeStatus && routeStatus !== "OK"
      ? "تعذر حساب المسار الحالي"
      : "جاري حساب المسار...";
  }

  return "بانتظار وصول موقع الفني.";
}

export default function TrackingMap({
  big = false,
  isLoaded,
  selectedOrder,
  mapCenter,
  customerLocation,
  technicianLocation,
  mapRef,
  fullMapRef,
}) {
  const [directions, setDirections] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeStatus, setRouteStatus] = useState("");

  const lastRoutePointRef = useRef(null);
  const directionsTimerRef = useRef(null);

  const status = selectedOrder ? orderStatus(selectedOrder) : "";
  const emergency = selectedOrder ? isEmergency(selectedOrder) : false;
  const trackingFinished = FINISHED_STATUSES.includes(status);

  const customer = safePosition(customerLocation);
  const technician = trackingFinished ? null : safePosition(technicianLocation);
  const fallbackCenter =
    safePosition(mapCenter) || customer || { lat: 30.0444, lng: 31.2357 };

  const canShowLiveRoute =
    isLoaded &&
    !trackingFinished &&
    customer &&
    technician &&
    window.google;

  const selectedKey = useMemo(() => {
    return String(selectedOrder?._id || selectedOrder?.id || selectedOrder?.orderId || "");
  }, [selectedOrder]);

  useEffect(() => {
    lastRoutePointRef.current = null;
    setDirections(null);
    setRouteInfo(null);
    setRouteStatus("");
  }, [selectedKey]);

  useEffect(() => {
    if (!canShowLiveRoute) {
      setDirections(null);
      setRouteInfo(null);
      setRouteStatus(trackingFinished ? "FINISHED" : "");
      return;
    }

    const movedDistance = metersBetween(lastRoutePointRef.current, technician);

    if (lastRoutePointRef.current && movedDistance < 80) {
      return;
    }

    lastRoutePointRef.current = technician;

    if (directionsTimerRef.current) {
      window.clearTimeout(directionsTimerRef.current);
    }

    directionsTimerRef.current = window.setTimeout(() => {
      const service = new window.google.maps.DirectionsService();

      service.route(
        {
          origin: technician,
          destination: customer,
          travelMode: window.google.maps.TravelMode.DRIVING,
          provideRouteAlternatives: false,
        },
        (result, routeResultStatus) => {
          if (routeResultStatus === "OK" && result) {
            const leg = result.routes?.[0]?.legs?.[0];

            setDirections(result);
            setRouteStatus("OK");
            setRouteInfo({
              distance: leg?.distance?.text || "",
              duration: leg?.duration?.text || "",
            });
          } else {
            setDirections(null);
            setRouteInfo(null);
            setRouteStatus(routeResultStatus || "ERROR");
          }
        }
      );
    }, 700);

    return () => {
      if (directionsTimerRef.current) {
        window.clearTimeout(directionsTimerRef.current);
      }
    };
  }, [
    canShowLiveRoute,
    selectedKey,
    technician?.lat,
    technician?.lng,
    customer?.lat,
    customer?.lng,
    trackingFinished,
  ]);

  if (!selectedOrder) {
    return (
      <div className="empty-box premium-map-empty">
        <MapPinned size={36} />
        <h3>لا يوجد طلب محدد</h3>
        <p>اختر طلبًا من القائمة لعرض موقع العميل والفني.</p>
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="empty-box premium-map-empty">
        <Route size={36} />
        <h3>جاري تحميل الخريطة</h3>
        <p>يتم تجهيز خدمة الخرائط والتتبع المباشر.</p>
      </div>
    );
  }

  return (
    <div className="uber-map-shell">
      <GoogleMap
        key={selectedKey}
        mapContainerStyle={
          big ? { width: "100%", height: "100%" } : mapContainerStyle
        }
        center={customer || fallbackCenter}
        zoom={15}
        onLoad={(map) => {
          if (big) fullMapRef.current = map;
          else mapRef.current = map;

          const center = customer || fallbackCenter;

          if (center) {
            map.setCenter(center);
            map.setZoom(15);
          }
        }}
        options={{
          styles: darkMapStyle,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "greedy",
          zoomControlOptions: {
            position: window.google?.maps?.ControlPosition?.LEFT_BOTTOM,
          },
        }}
      >
        {customer && (
          <>
            <Marker position={customer} opacity={0} />

            <MarkerBubble
              position={customer}
              type="customer"
              emergency={emergency}
              title={emergency ? "موقع البلاغ" : "موقع العميل"}
              subtitle={emergency ? "بلاغ طارئ" : "نقطة الخدمة"}
            />
          </>
        )}

        {technician && (
          <>
            <Marker position={technician} opacity={0} />

            <MarkerBubble
              position={technician}
              type="technician"
              title="الفني"
              subtitle="يتحرك الآن"
            />

            {directions && (
              <DirectionsRenderer
                directions={directions}
                options={{
                  suppressMarkers: true,
                  preserveViewport: true,
                  polylineOptions: {
                    strokeColor: emergency ? "#f43f5e" : "#22d3ee",
                    strokeWeight: big ? 7 : 6,
                    strokeOpacity: 0.95,
                  },
                }}
              />
            )}
          </>
        )}
      </GoogleMap>

      <div className={`map-floating-card ${emergency ? "emergency" : ""}`}>
        <div className="map-floating-icon">
          {trackingFinished ? (
            status === "completed" || status === "arrived" || status === "وصل" ? (
              <CheckCircle2 size={20} />
            ) : (
              <XCircle size={20} />
            )
          ) : emergency ? (
            <ShieldAlert size={20} />
          ) : (
            <Navigation size={20} />
          )}
        </div>

        <div>
          <b>
            {getTrackingTitle({
              trackingFinished,
              status,
              emergency,
            })}
          </b>

          <span>
            {getTrackingDescription({
              trackingFinished,
              routeInfo,
              routeStatus,
              technician,
            })}
          </span>
        </div>
      </div>

      {routeInfo && !trackingFinished && (
        <div className={`map-route-pill ${emergency ? "emergency" : ""}`}>
          <Clock3 size={16} />
          <span>{routeInfo.duration}</span>
        </div>
      )}

      {trackingFinished && (
        <div className="map-route-pill finished">
          {status === "completed" || status === "arrived" || status === "وصل" ? (
            <CheckCircle2 size={16} />
          ) : (
            <XCircle size={16} />
          )}

          <span>{statusLabels[status] || status}</span>
        </div>
      )}
    </div>
  );
}