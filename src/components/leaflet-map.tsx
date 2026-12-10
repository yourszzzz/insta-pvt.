"use client";

import { divIcon, latLngBounds } from "leaflet";
import { MapContainer, Marker, TileLayer, useMap } from "react-leaflet";
import { useEffect } from "react";

export type MapPin = {
  id: string;
  title: string;
  latitude: number;
  longitude: number;
  future?: boolean;
  category?: string;
};

const icon = (future: boolean) => divIcon({
  className: "",
  html: `<span class="heart-marker" style="font-size:${future ? "25px" : "29px"}">${future ? "♡" : "♥"}</span>`,
  iconSize: [30, 34],
  iconAnchor: [15, 30],
});

export default function LeafletMap({
  pins,
  onSelect,
}: {
  pins: MapPin[];
  onSelect: (id: string) => void;
}) {
  const first = pins[0];
  return (
    <MapContainer
      center={first ? [first.latitude, first.longitude] : [20, 0]}
      zoom={first ? 4 : 2}
      minZoom={2}
      scrollWheelZoom
      worldCopyJump
      className="leaflet-container"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitPins pins={pins} />
      {pins.map((pin) => (
        <Marker
          key={`${pin.future ? "wish" : "post"}-${pin.id}`}
          position={[pin.latitude, pin.longitude]}
          icon={icon(Boolean(pin.future))}
          title={pin.title}
          eventHandlers={{ click: () => onSelect(pin.id) }}
        />
      ))}
    </MapContainer>
  );
}

function FitPins({ pins }: { pins: MapPin[] }) {
  const map = useMap();

  useEffect(() => {
    if (!pins.length) return;
    const bounds = latLngBounds(pins.map((pin) => [pin.latitude, pin.longitude] as [number, number]));
    if (pins.length === 1) map.setView(bounds.getCenter(), 10, { animate: true });
    else map.fitBounds(bounds, { padding: [42, 42], maxZoom: 9, animate: true });
  }, [map, pins]);

  return null;
}
