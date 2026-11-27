// =========================================================================
// 0. ANIMASI SPLASH SCREEN & REGISTRASI SERVICE WORKER (PWA OFFLINE)
// =========================================================================
window.addEventListener('load', () => {
  const splash = document.getElementById('splash-screen');
  if (splash) {
    setTimeout(() => {
      splash.classList.add('fade-out');
      setTimeout(() => splash.remove(), 650);
    }, 1400);
  }

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Registrasi Service Worker gagal:', err);
    });
  }
});

let deferredPromptPWA = null;
const btnInstallPWA = document.getElementById('btn-install-pwa');

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPromptPWA = e;
  btnInstallPWA.classList.remove('hidden');
});

btnInstallPWA.addEventListener('click', async () => {
  if (!deferredPromptPWA) return;
  deferredPromptPWA.prompt();
  const { outcome } = await deferredPromptPWA.userChoice;
  if (outcome === 'accepted') {
    btnInstallPWA.classList.add('hidden');
  }
  deferredPromptPWA = null;
});

// =========================================================================
// 1. DATABASE LOKAL PERMANEN (INDEXEDDB) BERBASIS FOLDER / SESI KEGIATAN
// =========================================================================
const DB_NAME = 'LPRL_FieldMate_DB_V3';
const STORE_NAME = 'stasiun_survei';
let dbInstance = null;

function bukaDatabase() {
  return new Promise((resolve, reject) => {
    if (dbInstance) return resolve(dbInstance);
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('folderKey', 'folderKey', { unique: false });
      }
    };
    request.onsuccess = (e) => {
      dbInstance = e.target.result;
      resolve(dbInstance);
    };
    request.onerror = (e) => reject(e.target.error);
  });
}

async function tambahKeDB(item) {
  const db = await bukaDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).add(item);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

async function ambilSemuaDariDB() {
  const db = await bukaDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function hapusItemById(idTarget) {
  const db = await bukaDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(idTarget);
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

async function hapusByFolderKey(folderKeyTarget) {
  const db = await bukaDatabase();
  const semua = await ambilSemuaDariDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    semua.forEach(item => {
      if (item.folderKey === folderKeyTarget) {
        store.delete(item.id);
      }
    });
    tx.oncomplete = () => resolve();
    tx.onerror = (e) => reject(e.target.error);
  });
}

// =========================================================================
// 2. KONVERTER KOORDINAT & AUTO REVERSE-GEOCODING ALAMAT ALA TIMEMARK
// =========================================================================
function parseKoordinatInput(teksInput) {
  const bersih = teksInput.trim();
  if (!bersih) return null;

  const regexDMS = /(\d+)[°\s]+(\d+)['′\s]+([\d.]+)["″\s]*([NSLU])\s*[,;\s]+\s*(\d+)[°\s]+(\d+)['′\s]+([\d.]+)["″\s]*([EWBT])/i;
  const matchDMS = bersih.match(regexDMS);

  if (matchDMS) {
    const latDeg = parseFloat(matchDMS[1]);
    const latMin = parseFloat(matchDMS[2]);
    const latSec = parseFloat(matchDMS[3]);
    const latDir = matchDMS[4].toUpperCase();

    const lngDeg = parseFloat(matchDMS[5]);
    const lngMin = parseFloat(matchDMS[6]);
    const lngSec = parseFloat(matchDMS[7]);
    const lngDir = matchDMS[8].toUpperCase();

    let latDec = latDeg + (latMin / 60) + (latSec / 3600);
    if (latDir === 'S' || latDir === 'LS') latDec = -latDec;

    let lngDec = lngDeg + (lngMin / 60) + (lngSec / 3600);
    if (lngDir === 'W' || lngDir === 'B' || lngDir === 'BB') lngDec = -lngDec;

    return { lat: latDec, lng: lngDec };
  }

  const bagian = bersih.split(/[\s,;]+/).filter(Boolean);
  if (bagian.length >= 2) {
    const latVal = parseFloat(bagian[0].replace(/[°NSLU]/gi, ''));
    const lngVal = parseFloat(bagian[1].replace(/[°EWBT]/gi, ''));
    if (!isNaN(latVal) && !isNaN(lngVal) && Math.abs(latVal) <= 90 && Math.abs(lngVal) <= 180) {
      const finalLat = /[S]/i.test(bagian[0]) ? -Math.abs(latVal) : latVal;
      const finalLng = /[W]/i.test(bagian[1]) ? -Math.abs(lngVal) : lngVal;
      return { lat: finalLat, lng: finalLng };
    }
  }

  return null;
}

function formatDesimalKeDMS(lat, lng) {
  const konversi = (val, posChar, negChar) => {
    const arah = val >= 0 ? posChar : negChar;
    const abs = Math.abs(val);
    const deg = Math.floor(abs);
    const minFloat = (abs - deg) * 60;
    const min = Math.floor(minFloat);
    const sec = ((minFloat - min) * 60).toFixed(2);
    return `${deg}°${String(min).padStart(2, '0')}'${String(sec).padStart(5, '0')}"${arah}`;
  };
  return `${konversi(lat, 'N', 'S')} ${konversi(lng, 'E', 'W')}`;
}

function formatDerajatTimemark(lat, lng) {
  const latStr = `${Math.abs(parseFloat(lat)).toFixed(6)}°${parseFloat(lat) >= 0 ? 'N' : 'S'}`;
  const lngStr = `${Math.abs(parseFloat(lng)).toFixed(6)}°${parseFloat(lng) >= 0 ? 'E' : 'W'}`;
  return `${latStr}, ${lngStr}`;
}

function buatKodeFotoUnik() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let hasil = '';
  for (let i = 0; i < 14; i++) {
    hasil += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return hasil;
}

async function deteksiAlamatOtomatis(lat, lng) {
  if (!navigator.onLine) {
    return `Wilayah Perairan / Offline (${formatDerajatTimemark(lat, lng)})`;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=id`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      if (data && data.address) {
        const a = data.address;
        const tempat = a.neighbourhood || a.suburb || a.village || a.hamlet || a.road || '';
        const kec = a.city_district || a.district || a.subdistrict || '';
        const kota = a.city || a.county || a.regency || '';
        const prov = a.state || '';
        const kodePos = a.postcode || '';

        const bagian = [
          tempat,
          kec ? (kec.toLowerCase().startsWith('kec') ? kec : `Kec. ${kec}`) : '',
          kota,
          `${prov} ${kodePos}`.trim()
        ].filter(Boolean);

        if (bagian.length > 0) {
          return bagian.join(', ');
        }
        if (data.display_name) {
          return data.display_name.split(',').slice(0, 4).join(', ').trim();
        }
      }
    }
  } catch (e) {
    // Lanjut ke cadangan kedua jika Nominatim lambat
  }

  try {
    const res2 = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=id`);
    if (res2.ok) {
      const d2 = await res2.json();
      const bagian2 = [d2.locality, d2.city, d2.principalSubdivision].filter(Boolean);
      if (bagian2.length > 0) return bagian2.join(', ');
    }
  } catch (e2) {
    // Abaikan jika gagal
  }

  return `Wilayah Survei (${formatDerajatTimemark(lat, lng)})`;
}

// =========================================================================
// 3. INISIALISASI PETA, GRID KOORDINAT OFFLINE, & STATUS KONEKSI
// =========================================================================
const map = L.map('map').setView([-6.15, 105.85], 10);

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  attribution: 'Tiles &copy; Esri'
}).addTo(map);

const layerGridKoordinat = L.layerGroup().addTo(map);
function gambarGridKoordinat() {
  layerGridKoordinat.clearLayers();
  const bounds = map.getBounds();
  const zoom = map.getZoom();
  const step = zoom >= 14 ? 0.01 : zoom >= 11 ? 0.05 : 0.25;

  const startLat = Math.floor(bounds.getSouth() / step) * step;
  const endLat = Math.ceil(bounds.getNorth() / step) * step;
  const startLng = Math.floor(bounds.getWest() / step) * step;
  const endLng = Math.ceil(bounds.getEast() / step) * step;

  for (let lat = startLat; lat <= endLat; lat += step) {
    L.polyline([[lat, startLng], [lat, endLng]], {
      color: '#38bdf8', weight: 0.7, opacity: 0.35, dashArray: '4, 6'
    }).addTo(layerGridKoordinat);
  }
  for (let lng = startLng; lng <= endLng; lng += step) {
    L.polyline([[startLat, lng], [endLat, lng]], {
      color: '#38bdf8', weight: 0.7, opacity: 0.35, dashArray: '4, 6'
    }).addTo(layerGridKoordinat);
  }
}
map.on('moveend', gambarGridKoordinat);
gambarGridKoordinat();

function perbaruiStatusKoneksi() {
  const badge = document.getElementById('status-koneksi');
  if (navigator.onLine) {
    badge.innerText = 'Online';
    badge.className = 'badge-online';
  } else {
    badge.innerText = 'Offline Mode';
    badge.className = 'badge-offline';
  }
}
window.addEventListener('online', perbaruiStatusKoneksi);
window.addEventListener('offline', perbaruiStatusKoneksi);
perbaruiStatusKoneksi();

let layerKmlRencana = null;
let garisNavigasi = null;
let targetNavigasi = null;
let sudahGetarTiba = false;
const layerPinAktual = L.layerGroup().addTo(map);

let markerPosisiSaya = null;
let lingkaranAkurasi = null;
let posisiTerakhirSaya = null;
let ikutiPosisiOtomatis = true;
let sudutKompasTerakhir = 0;

let semuaArsipTitik = [];
let stasiunAktif = null;
let daftarFotoAktif = [];

function dapatkanFolderAktifInfo() {
  const namaRaw = document.getElementById('nama-misi').value.trim() || 'Survei Lapangan Umum';
  const jenis = document.getElementById('jenis-survei').value;
  const labelJenis = document.getElementById('jenis-survei').options[document.getElementById('jenis-survei').selectedIndex].text;
  const folderKey = `${namaRaw.toLowerCase()}__${jenis}`;
  return { nama: namaRaw, jenis, labelJenis, folderKey };
}

// =========================================================================
// 4. PELACAK LOKASI LIVE & KOMPAS MAGNETIK HP
// =========================================================================
function buatIkonPanah(sudutDerajat = 0) {
  return L.divIcon({
    className: 'vessel-marker',
    html: `<div class="vessel-arrow" style="transform: rotate(${sudutDerajat}deg);"></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });
}

function tanganiOrientasiKompas(event) {
  let heading = null;
  if (typeof event.webkitCompassHeading !== 'undefined') {
    heading = event.webkitCompassHeading;
  } else if (event.alpha !== null) {
    heading = 360 - event.alpha;
  }
  if (heading !== null && !isNaN(heading)) {
    sudutKompasTerakhir = heading;
    if (markerPosisiSaya) {
      markerPosisiSaya.setIcon(buatIkonPanah(sudutKompasTerakhir));
    }
  }
}

document.getElementById('btn-kompas-aktif').addEventListener('click', async function() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const state = await DeviceOrientationEvent.requestPermission();
      if (state === 'granted') {
        window.addEventListener('deviceorientation', tanganiOrientasiKompas, true);
        this.innerText = 'Kompas Aktif';
      }
    } catch (e) {
      alert('Izin sensor kompas ditolak: ' + e.message);
    }
  } else {
    window.addEventListener('deviceorientationabsolute', tanganiOrientasiKompas, true);
    window.addEventListener('deviceorientation', tanganiOrientasiKompas, true);
    this.innerText = 'Kompas Aktif';
  }
});

function mulaiPelacakanLive() {
  if (!navigator.geolocation) return;

  navigator.geolocation.watchPosition(
    function(pos) {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const akurasi = pos.coords.accuracy;
      const gpsHeading = pos.coords.heading !== null && !isNaN(pos.coords.heading) ? pos.coords.heading : sudutKompasTerakhir;

      posisiTerakhirSaya = [lat, lng];

      if (!markerPosisiSaya) {
        lingkaranAkurasi = L.circle([lat, lng], {
          radius: akurasi, color: '#38bdf8', fillColor: '#0284c7', fillOpacity: 0.2, weight: 1
        }).addTo(map);

        markerPosisiSaya = L.marker([lat, lng], {
          icon: buatIkonPanah(gpsHeading), zIndexOffset: 1000
        }).addTo(map).bindPopup('<b>Posisi Perangkat Anda Sekarang</b>');

        if (semuaArsipTitik.length === 0 && !layerKmlRencana) {
          map.setView([lat, lng], 15);
        }
      } else {
        markerPosisiSaya.setLatLng([lat, lng]);
        markerPosisiSaya.setIcon(buatIkonPanah(gpsHeading));
        lingkaranAkurasi.setLatLng([lat, lng]);
        lingkaranAkurasi.setRadius(akurasi);

        if (ikutiPosisiOtomatis) {
          map.panTo([lat, lng]);
        }
      }

      if (targetNavigasi) {
        perbaruiGarisNavigasi(lat, lng);
      }
    },
    function(err) {
      console.warn('Menunggu sinyal GPS:', err.message);
    },
    { enableHighAccuracy: true, maximumAge: 3000 }
  );
}

mulaiPelacakanLive();

map.on('dragstart', function() {
  ikutiPosisiOtomatis = false;
});

document.getElementById('btn-locate-me').addEventListener('click', function() {
  ikutiPosisiOtomatis = true;
  if (posisiTerakhirSaya) {
    map.setView(posisiTerakhirSaya, 16);
    markerPosisiSaya.openPopup();
  } else {
    alert('Sedang mencari sinyal GPS perangkat...');
  }
});

// =========================================================================
// 5. IMPOR KML RENCANA & NAVIGASI PROXIMITY ALERT
// =========================================================================
document.getElementById('input-kml').addEventListener('change', function(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const parser = new DOMParser();
      const kmlDom = parser.parseFromString(e.target.result, 'text/xml');
      const geojson = toGeoJSON.kml(kmlDom);

      if (layerKmlRencana) map.removeLayer(layerKmlRencana);
      ikutiPosisiOtomatis = false;

      layerKmlRencana = L.geoJSON(geojson, {
        style: { color: '#facc15', weight: 2 },
        onEachFeature: function(feature, layer) {
          const namaRaw = (feature.properties && feature.properties.name) ? feature.properties.name : 'Titik Rencana';
          const namaAman = String(namaRaw).replace(/['"]/g, '');

          if (feature.geometry && feature.geometry.type === 'Point') {
            const [lng, lat] = feature.geometry.coordinates;
            layer.bindPopup(`
              <b>Rencana KML:</b> ${namaAman}<br>
              <small>${formatDesimalKeDMS(lat, lng)}</small><br><br>
              <button type="button" onclick="mulaiNavigasi('${namaAman}', ${lat}, ${lng})" style="background:#0284c7;color:#fff;padding:6px 10px;border:none;border-radius:4px;cursor:pointer;font-weight:bold;">
                Navigasi ke Titik Ini
              </button>
            `);
          } else {
            layer.bindPopup(`<b>Area KML:</b> ${namaAman}`);
          }
        }
      }).addTo(map);

      const bounds = layerKmlRencana.getBounds();
      if (bounds && bounds.isValid()) {
        map.fitBounds(bounds);
      }
    } catch (err) {
      alert('Gagal membaca isi file KML: ' + err.message);
    }
  };
  reader.readAsText(file);
});

window.mulaiNavigasi = function(nama, latTarget, lngTarget) {
  targetNavigasi = { nama, lat: latTarget, lng: lngTarget };
  sudahGetarTiba = false;
  const banner = document.getElementById('nav-banner');
  banner.classList.remove('hidden', 'nav-arrived');

  if (posisiTerakhirSaya) {
    perbaruiGarisNavigasi(posisiTerakhirSaya[0], posisiTerakhirSaya[1]);
  } else {
    document.getElementById('nav-info').innerText = `Target: ${nama} (${formatDesimalKeDMS(latTarget, lngTarget)})`;
  }
};

function perbaruiGarisNavigasi(latNow, lngNow) {
  if (!targetNavigasi) return;
  const jarak = Math.round(map.distance([latNow, lngNow], [targetNavigasi.lat, targetNavigasi.lng]));
  const banner = document.getElementById('nav-banner');
  const info = document.getElementById('nav-info');

  if (jarak <= 15) {
    banner.classList.add('nav-arrived');
    info.innerText = `TIBA DI TITIK: ${targetNavigasi.nama} (Jarak: ${jarak} m)`;
    if (!sudahGetarTiba && navigator.vibrate) {
      navigator.vibrate([300, 150, 300]);
      sudahGetarTiba = true;
    }
  } else {
    banner.classList.remove('nav-arrived');
    info.innerText = `Target: ${targetNavigasi.nama} | Jarak: ${jarak} meter`;
  }

  if (garisNavigasi) map.removeLayer(garisNavigasi);
  garisNavigasi = L.polyline([[latNow, lngNow], [targetNavigasi.lat, targetNavigasi.lng]], {
    color: jarak <= 15 ? '#22c55e' : '#ef4444', weight: 3, dashArray: '6, 8'
  }).addTo(map);
}

document.getElementById('btn-batal-nav').addEventListener('click', function() {
  targetNavigasi = null;
  if (garisNavigasi) map.removeLayer(garisNavigasi);
  document.getElementById('nav-banner').classList.add('hidden');
});

// =========================================================================
// 6. MANAJEMEN FOLDER SESI & MARKING TITIK
// =========================================================================
const templateFormulir = {
  sedimen: [
    { id: 'kedalaman', label: 'Kedalaman Perairan (meter)', type: 'number', placeholder: 'Contoh: 12.5' },
    { id: 'substrat', label: 'Jenis & Warna Substrat', type: 'text', placeholder: 'Contoh: Lumpur pasiran abu-abu' },
    { id: 'catatan', label: 'Catatan Pengambilan Grab', type: 'text', placeholder: 'Contoh: Sampel penuh 1 kantong' }
  ],
  pkkprl: [
    { id: 'kesesuaian', label: 'Status Kesesuaian Lokasi', type: 'text', placeholder: 'Sesuai / Di luar poligon permohonan' },
    { id: 'aktivitas', label: 'Aktivitas Eksisting di Laut', type: 'text', placeholder: 'Contoh: Dermaga / Keramba / Kosong' },
    { id: 'catatan', label: 'Catatan Verifikasi Lapangan', type: 'text', placeholder: 'Keterangan tambahan di lokasi' }
  ],
  ekosistem: [
    { id: 'ekosistem', label: 'Tipe Ekosistem Utama', type: 'text', placeholder: 'Terumbu Karang / Lamun / Mangrove' },
    { id: 'kondisi', label: 'Estimasi Tutupan & Kondisi', type: 'text', placeholder: 'Contoh: Karang hidup sedang ±45%' },
    { id: 'catatan', label: 'Catatan Visibilitas / Arus', type: 'text', placeholder: 'Keterangan kondisi perairan' }
  ],
  custom: [
    { id: 'parameter', label: 'Parameter / Objek Pengamatan', type: 'text', placeholder: 'Isi objek yang diamati' },
    { id: 'catatan', label: 'Catatan Lapangan', type: 'text', placeholder: 'Keterangan lengkap di titik ini' }
  ]
};

document.getElementById('btn-folder-baru').addEventListener('click', function() {
  document.getElementById('nama-misi').value = '';
  document.getElementById('nama-misi').focus();
  renderTampilanFolderAktif();
});

document.getElementById('pilih-folder-sesi').addEventListener('change', function() {
  const val = this.value;
  if (!val) return;
  const [namaAsli, jenisAsli] = val.split('||');
  document.getElementById('nama-misi').value = namaAsli;
  document.getElementById('jenis-survei').value = jenisAsli;
  renderTampilanFolderAktif();
});

document.getElementById('nama-misi').addEventListener('input', renderTampilanFolderAktif);
document.getElementById('jenis-survei').addEventListener('change', renderTampilanFolderAktif);

document.getElementById('btn-gps-hp').addEventListener('click', function() {
  if (posisiTerakhirSaya) {
    bukaFormStasiun(
      posisiTerakhirSaya[0].toFixed(6),
      posisiTerakhirSaya[1].toFixed(6),
      'GPS Perangkat'
    );
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function(pos) {
      bukaFormStasiun(
        pos.coords.latitude.toFixed(6),
        pos.coords.longitude.toFixed(6),
        `GPS HP (±${Math.round(pos.coords.accuracy)}m)`
      );
    },
    function(err) {
      alert('Sinyal GPS perangkat belum aktif (' + err.message + '). Silakan gunakan Input Manual / Garmin.');
      document.getElementById('panel-input-manual').classList.remove('hidden');
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
});

document.getElementById('btn-buka-manual').addEventListener('click', function() {
  const panel = document.getElementById('panel-input-manual');
  panel.classList.toggle('hidden');
  document.getElementById('manual-coord-single').focus();
});

document.getElementById('btn-tutup-manual').addEventListener('click', function() {
  document.getElementById('panel-input-manual').classList.add('hidden');
});

document.getElementById('btn-proses-manual').addEventListener('click', function() {
  const teks = document.getElementById('manual-coord-single').value;
  const hasil = parseKoordinatInput(teks);

  if (!hasil) {
    alert('Format koordinat tidak dikenali.\nGunakan contoh:\n6°20\'51.05"S 105°49\'34.26"E\natau\n-6.347514 105.826183');
    return;
  }

  document.getElementById('panel-input-manual').classList.add('hidden');
  document.getElementById('manual-coord-single').value = '';
  map.setView([hasil.lat, hasil.lng], 15);
  bukaFormStasiun(hasil.lat.toFixed(6), hasil.lng.toFixed(6), 'GPS Garmin / Manual');
});

async function bukaFormStasiun(lat, lng, sumber) {
  const folderInfo = dapatkanFolderAktifInfo();
  const titikDalamFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);

  const nomorUrut = titikDalamFolder.length + 1;
  const kode = `ST-${String(nomorUrut).padStart(2, '0')}`;
  const dms = formatDesimalKeDMS(parseFloat(lat), parseFloat(lng));
  const derajatTm = formatDerajatTimemark(lat, lng);
  const waktu = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) + ' WIB';

  stasiunAktif = {
    kode,
    lat,
    lng,
    dms,
    derajatTm,
    sumber,
    waktu,
    alamat: 'Mendeteksi alamat lokasi...',
    folderKey: folderInfo.folderKey,
    misi: folderInfo.nama,
    jenisSurvei: folderInfo.jenis,
    labelJenis: folderInfo.labelJenis
  };
  daftarFotoAktif = [];
  matikanKamera();

  document.getElementById('judul-form-stasiun').innerText = `${folderInfo.nama} — Titik ${kode}`;
  document.getElementById('coord-form-stasiun').innerText = `${derajatTm}`;
  document.getElementById('keterangan-foto-aktif').value = '';

  const inputAlamat = document.getElementById('alamat-stasiun-aktif');
  inputAlamat.value = 'Mendeteksi alamat lokasi otomatis...';
  renderGaleriFotoStasiunAktif();

  const container = document.getElementById('dynamic-fields-container');
  container.innerHTML = '';

  templateFormulir[folderInfo.jenis].forEach(field => {
    container.innerHTML += `
      <div class="input-group">
        <label for="field-${field.id}">${field.label}:</label>
        <input type="${field.type}" id="field-${field.id}" data-label="${field.label}" placeholder="${field.placeholder}">
      </div>
    `;
  });

  document.getElementById('form-stasiun-panel').classList.remove('hidden');
  document.getElementById('form-stasiun-panel').scrollIntoView({ behavior: 'smooth' });

  const alamatTerdeteksi = await deteksiAlamatOtomatis(parseFloat(lat), parseFloat(lng));
  if (stasiunAktif && stasiunAktif.kode === kode) {
    stasiunAktif.alamat = alamatTerdeteksi;
    inputAlamat.value = alamatTerdeteksi;
    const liveAlamatEl = document.getElementById('tm-alamat-live');
    if (liveAlamatEl) liveAlamatEl.innerText = alamatTerdeteksi;
  }
}

document.getElementById('alamat-stasiun-aktif').addEventListener('input', function() {
  if (stasiunAktif) {
    stasiunAktif.alamat = this.value;
    const liveAlamatEl = document.getElementById('tm-alamat-live');
    if (liveAlamatEl) liveAlamatEl.innerText = this.value || stasiunAktif.misi;
  }
});

// =========================================================================
// 7. KAMERA LIVE TIMEMARK (4:3 + MINI-MAP + ALAMAT OTOMATIS + MULTI-FOTO)
// =========================================================================
let streamKameraAktif = null;
let modeKameraBelakang = true;
let intervalJamTimemark = null;

function matikanKamera() {
  if (streamKameraAktif) {
    streamKameraAktif.getTracks().forEach(track => track.stop());
    streamKameraAktif = null;
  }
  if (intervalJamTimemark) {
    clearInterval(intervalJamTimemark);
    intervalJamTimemark = null;
  }
  document.getElementById('kamera-live-box').classList.add('hidden');
}

async function nyalakanKameraLive() {
  if (!stasiunAktif) return;
  matikanKamera();

  const videoEl = document.getElementById('video-live');
  const constraints = {
    video: {
      facingMode: modeKameraBelakang ? { ideal: 'environment' } : 'user',
      width: { ideal: 1280 },
      height: { ideal: 960 }
    },
    audio: false
  };

  try {
    streamKameraAktif = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = streamKameraAktif;
    document.getElementById('kamera-live-box').classList.remove('hidden');

    const alamatAktif = document.getElementById('alamat-stasiun-aktif').value.trim() || stasiunAktif.alamat;
    document.getElementById('tm-alamat-live').innerText = alamatAktif;
    document.getElementById('tm-coord-live').innerText = stasiunAktif.derajatTm;

    const updateJam = () => {
      const now = new Date();
      document.getElementById('tm-jam-besar').innerText = now.toLocaleTimeString('id-ID', {
        hour: '2-digit', minute: '2-digit'
      }).replace('.', ':');
      document.getElementById('tm-tanggal-live').innerText = now.toLocaleDateString('id-ID', {
        weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
      });
    };
    updateJam();
    intervalJamTimemark = setInterval(updateJam, 1000);
  } catch (err) {
    alert('Kamera tidak dapat diakses. Pastikan izin kamera di browser aktif. (' + err.message + ')');
  }
}

document.getElementById('btn-buka-kamera').addEventListener('click', nyalakanKameraLive);
document.getElementById('btn-tutup-kamera').addEventListener('click', matikanKamera);

document.getElementById('btn-ganti-kamera').addEventListener('click', function() {
  modeKameraBelakang = !modeKameraBelakang;
  nyalakanKameraLive();
});

function muatTileMiniMap(lat, lng, zoom = 15) {
  return new Promise((resolve) => {
    if (!navigator.onLine) return resolve(null);

    const latRad = (lat * Math.PI) / 180;
    const n = Math.pow(2, zoom);
    const xTile = Math.floor(((lng + 180) / 360) * n);
    const yTile = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 2500);

    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${yTile}/${xTile}`;
  });
}

function gambarMiniMapTimemark(ctx, x, y, size, imgTile) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x - 3, y - 3, size + 6, size + 6);

  ctx.beginPath();
  ctx.rect(x, y, size, size);
  ctx.clip();

  if (imgTile) {
    ctx.drawImage(imgTile, x, y, size, size);
  } else {
    ctx.fillStyle = '#0f2942';
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const step = (size / 4) * i;
      ctx.beginPath(); ctx.moveTo(x + step, y); ctx.lineTo(x + step, y + size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y + step); ctx.lineTo(x + size, y + step); ctx.stroke();
    }
    ctx.fillStyle = '#bae6fd';
    ctx.font = `bold ${Math.round(size * 0.09)}px Arial`;
    ctx.fillText('LPRL RADAR', x + 6, y + 14);
  }

  const cx = x + size / 2;
  const cy = y + size / 2;
  const r = Math.max(7, Math.round(size * 0.085));

  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.6, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.85, cy - r * 0.2);
  ctx.lineTo(cx + r * 0.85, cy - r * 0.2);
  ctx.lineTo(cx, cy + r * 1.3);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.6, r * 0.38, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function gambarLencanaVektorKKP(ctx, x, y, size) {
  ctx.fillStyle = '#004b87';
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#facc15';
  ctx.font = `bold ${Math.round(size * 0.32)}px Arial`;
  ctx.textAlign = 'center';
  ctx.fillText('KKP', x + size / 2, y + (size / 2) + 4);
  ctx.textAlign = 'left';
}

function gambarTeksDenganShadow(ctx, teks, x, y, fontStr, warna, maxW) {
  let ukuran = parseFloat(fontStr.match(/(\d+(?:\.\d+)?)px/)[1]);
  const prefix = fontStr.split(/\d+(?:\.\d+)?px/)[0];
  ctx.font = `${prefix}${ukuran}px Arial`;

  while (ctx.measureText(teks).width > maxW && ukuran > 9) {
    ukuran -= 0.5;
    ctx.font = `${prefix}${ukuran}px Arial`;
  }

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = warna;
  ctx.fillText(teks, x, y);
  ctx.restore();
}

function bungkusTeksDuaBaris(ctx, teks, fontStr, maxW) {
  ctx.font = fontStr;
  if (ctx.measureText(teks).width <= maxW) {
    return [teks];
  }
  const kata = teks.split(' ');
  let baris1 = '';
  let sisaIndex = 0;

  for (let i = 0; i < kata.length; i++) {
    const uji = baris1 ? `${baris1} ${kata[i]}` : kata[i];
    if (ctx.measureText(uji).width <= maxW) {
      baris1 = uji;
      sisaIndex = i + 1;
    } else {
      break;
    }
  }
  const baris2 = kata.slice(sisaIndex).join(' ');
  return baris2 ? [baris1, baris2] : [baris1];
}

document.getElementById('btn-jepret-foto').addEventListener('click', async function() {
  const videoEl = document.getElementById('video-live');
  if (!videoEl.videoWidth || !stasiunAktif) return;

  const btnJepret = this;
  btnJepret.disabled = true;
  btnJepret.innerText = 'Memproses...';

  const canvas = document.getElementById('watermark-canvas');
  const ctx = canvas.getContext('2d');

  const pilihanOrientasi = document.getElementById('orientasi-foto').value;
  let targetMode = pilihanOrientasi;
  if (targetMode === 'auto') {
    targetMode = window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait';
  }

  const srcW = videoEl.videoWidth;
  const srcH = videoEl.videoHeight;
  const targetRatio = targetMode === 'landscape' ? (4 / 3) : (3 / 4);
  const srcRatio = srcW / srcH;

  let cropX = 0, cropY = 0, cropW = srcW, cropH = srcH;
  if (srcRatio > targetRatio) {
    cropW = Math.round(srcH * targetRatio);
    cropX = Math.round((srcW - cropW) / 2);
  } else if (srcRatio < targetRatio) {
    cropH = Math.round(srcW / targetRatio);
    cropY = Math.round((srcH - cropH) / 2);
  }

  canvas.width = targetMode === 'landscape' ? 1200 : 900;
  canvas.height = targetMode === 'landscape' ? 900 : 1200;

  const imgTile = await muatTileMiniMap(parseFloat(stasiunAktif.lat), parseFloat(stasiunAktif.lng), 15);
  const imgLogo = await new Promise((resolve) => {
    if (window.location.protocol === 'file:') return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/logo-kkp.png';
  });

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, canvas.width, canvas.height);

  const grad = ctx.createLinearGradient(0, canvas.height * 0.58, 0, canvas.height);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  grad.addColorStop(1, 'rgba(0, 15, 30, 0.76)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, canvas.height * 0.58, canvas.width, canvas.height * 0.42);

  const margin = Math.round(canvas.width * 0.032);

  // Mini-Map di Pojok Kiri Atas
  const mapSize = Math.round(Math.min(canvas.width, canvas.height) * 0.22);
  gambarMiniMapTimemark(ctx, margin, margin, mapSize, imgTile);

  // Label Instansi di Pojok Kanan Atas
  ctx.save();
  ctx.textAlign = 'right';
  gambarTeksDenganShadow(ctx, 'LPRL SERANG - KKP', canvas.width - margin, margin + 22, 'bold 20px ', '#facc15', 320);
  gambarTeksDenganShadow(ctx, 'Foto Survei Geotagging', canvas.width - margin, margin + 44, 'normal 14px ', '#ffffff', 320);
  ctx.restore();

  const now = new Date();
  const jamStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':');
  const tglStr = now.toLocaleDateString('id-ID', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  });
  const kodeUnik = buatKodeFotoUnik();
  const ketFoto = document.getElementById('keterangan-foto-aktif').value.trim();
  const alamatFinal = document.getElementById('alamat-stasiun-aktif').value.trim() || stasiunAktif.alamat;

  const textX = margin + 16;
  const maxTextW = canvas.width - textX - margin - 26;

  const barisKeterangan = [];
  barisKeterangan.push({ teks: tglStr, warna: '#ffffff', style: 'bold ', size: 22 });

  const barisAlamat = bungkusTeksDuaBaris(ctx, alamatFinal, 'bold 19px Arial', maxTextW);
  barisAlamat.forEach(b => {
    barisKeterangan.push({ teks: b, warna: '#ffffff', style: 'normal ', size: 19 });
  });

  const labelMisi = ketFoto
    ? `${stasiunAktif.misi} (${stasiunAktif.kode}) — ${ketFoto}`
    : `${stasiunAktif.misi} — Titik ${stasiunAktif.kode}`;
  barisKeterangan.push({ teks: labelMisi, warna: '#fef08a', style: 'bold ', size: 18 });
  barisKeterangan.push({ teks: stasiunAktif.derajatTm, warna: '#ffffff', style: 'bold ', size: 19 });
  barisKeterangan.push({ teks: `Kode Foto: ${kodeUnik} | LPRL Serang`, warna: '#cbd5e1', style: 'normal ', size: 15 });

  const lineSpacing = 26;
  const textBlockH = barisKeterangan.length * lineSpacing;
  const bottomY = canvas.height - margin;
  const textStartY = bottomY - textBlockH + 18;

  // Kartu Putih Jam Besar + Logo KKP (Spasi & jarak lega)
  const pillH = 66;
  const pillW = 228;
  const pillY = textStartY - pillH - 28;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.roundRect(margin, pillY, pillW, pillH, 10);
  ctx.fill();

  ctx.fillStyle = '#00203f';
  ctx.font = 'bold 34px Arial';
  ctx.letterSpacing = '1.5px';
  ctx.fillText(jamStr, margin + 16, pillY + 45);
  ctx.letterSpacing = '0px';

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(margin + 136, pillY + 12);
  ctx.lineTo(margin + 136, pillY + pillH - 12);
  ctx.stroke();

  const logoSize = 46;
  const logoX = margin + 156;
  const logoY = pillY + 10;
  if (imgLogo) {
    ctx.drawImage(imgLogo, logoX, logoY, logoSize, logoSize);
  } else {
    gambarLencanaVektorKKP(ctx, logoX, logoY, logoSize);
  }
  ctx.restore();

  // Garis Kuning Vertikal di Kiri Blok Teks
  ctx.fillStyle = '#facc15';
  ctx.fillRect(margin, textStartY - 18, 5, textBlockH - 4);

  barisKeterangan.forEach((item, idx) => {
    gambarTeksDenganShadow(
      ctx,
      item.teks,
      textX,
      textStartY + idx * lineSpacing,
      `${item.style}${item.size}px `,
      item.warna,
      maxTextW
    );
  });

  // Kode Verifikasi Vertikal di Tepi Kanan Foto
  ctx.save();
  ctx.translate(canvas.width - 14, canvas.height - margin);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.font = 'bold 13px Arial';
  ctx.fillText(`${kodeUnik}  LPRL-KKP Verified`, 0, 0);
  ctx.restore();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const nomorFoto = daftarFotoAktif.length + 1;
  const namaSlug = stasiunAktif.misi.replace(/\s+/g, '_');
  const namaFile = `${namaSlug}_${stasiunAktif.kode}_Foto${nomorFoto}.jpg`;

  daftarFotoAktif.push({
    idFoto: Date.now() + Math.random(),
    namaFile,
    keterangan: ketFoto || `Foto ${nomorFoto}`,
    kodeUnik,
    dataUrl
  });

  document.getElementById('keterangan-foto-aktif').value = '';
  renderGaleriFotoStasiunAktif();

  btnJepret.disabled = false;
  btnJepret.innerText = 'Jepret Foto';
});

function renderGaleriFotoStasiunAktif() {
  const box = document.getElementById('galeri-stasiun-box');
  const grid = document.getElementById('daftar-foto-stasiun');
  const counter = document.getElementById('jumlah-foto-stasiun');

  counter.innerText = daftarFotoAktif.length;
  if (daftarFotoAktif.length === 0) {
    box.classList.add('hidden');
    grid.innerHTML = '';
    return;
  }

  box.classList.remove('hidden');
  grid.innerHTML = '';

  daftarFotoAktif.forEach((foto, idx) => {
    const card = document.createElement('div');
    card.className = 'photo-card';
    card.innerHTML = `
      <img src="${foto.dataUrl}" alt="${foto.keterangan}">
      <div class="photo-card-body">
        <strong>#${idx + 1} ${foto.keterangan}</strong>
        <div class="photo-card-actions">
          <a href="${foto.dataUrl}" download="${foto.namaFile}" class="btn-export">Unduh</a>
          <button type="button" class="btn-danger-small" onclick="hapusFotoSementara(${idx})">Hapus</button>
        </div>
      </div>
    `;
    grid.appendChild(card);
  });
}

window.hapusFotoSementara = function(index) {
  daftarFotoAktif.splice(index, 1);
  renderGaleriFotoStasiunAktif();
};

// =========================================================================
// 8. SIMPAN TITIK BESERTA SEMUA FOTONYA KE FOLDER & RENDER ARSIP
// =========================================================================
document.getElementById('btn-simpan-stasiun').addEventListener('click', async function() {
  if (!stasiunAktif) return;

  const alamatFinal = document.getElementById('alamat-stasiun-aktif').value.trim() || stasiunAktif.alamat;
  const inputs = document.querySelectorAll('#dynamic-fields-container input');
  const atribut = {};
  inputs.forEach(inp => {
    atribut[inp.dataset.label] = inp.value || '-';
  });

  const daftarNamaFile = daftarFotoAktif.length > 0
    ? daftarFotoAktif.map(f => f.namaFile).join('; ')
    : 'Tidak ada foto';

  const dataLengkap = {
    ...stasiunAktif,
    alamat: alamatFinal,
    atribut,
    namaFileFoto: daftarNamaFile,
    fotos: daftarFotoAktif
  };

  try {
    await tambahKeDB(dataLengkap);
    stasiunAktif = null;
    daftarFotoAktif = [];
    matikanKamera();
    document.getElementById('form-stasiun-panel').classList.add('hidden');
    await muatDanRenderArsip();
  } catch (err) {
    alert('Terjadi kesalahan saat menyimpan stasiun: ' + err.message);
  }
});

document.getElementById('btn-batal-stasiun').addEventListener('click', function() {
  stasiunAktif = null;
  daftarFotoAktif = [];
  matikanKamera();
  document.getElementById('form-stasiun-panel').classList.add('hidden');
});

window.hapusTitikSatuan = async function(idDb, kodeStasiun) {
  if (confirm(`Hapus titik ${kodeStasiun} beserta semua fotonya dari folder ini?`)) {
    await hapusItemById(idDb);
    await muatDanRenderArsip();
  }
};

async function muatDanRenderArsip() {
  semuaArsipTitik = await ambilSemuaDariDB();
  perbaruiDropdownFolder();
  renderTampilanFolderAktif();
}

function perbaruiDropdownFolder() {
  const selectFolder = document.getElementById('pilih-folder-sesi');
  const folderMap = new Map();

  semuaArsipTitik.forEach(item => {
    const key = `${item.misi}||${item.jenisSurvei}`;
    if (!folderMap.has(key)) {
      folderMap.set(key, { nama: item.misi, jenis: item.jenisSurvei, labelJenis: item.labelJenis, jumlah: 0 });
    }
    folderMap.get(key).jumlah += 1;
  });

  const folderAktif = dapatkanFolderAktifInfo();
  const nilaiSekarang = `${folderAktif.nama}||${folderAktif.jenis}`;

  selectFolder.innerHTML = `<option value="">-- Folder Aktif: ${folderAktif.nama} (${folderAktif.labelJenis}) --</option>`;
  folderMap.forEach((val, key) => {
    const selected = key === nilaiSekarang ? 'selected' : '';
    selectFolder.innerHTML += `<option value="${key}" ${selected}>${val.nama} [${val.labelJenis}] — (${val.jumlah} Titik)</option>`;
  });

  document.getElementById('info-total-arsip').innerText =
    `Total arsip tersimpan permanen di perangkat: ${semuaArsipTitik.length} titik dalam ${folderMap.size} folder`;
}

function renderTampilanFolderAktif() {
  const folderInfo = dapatkanFolderAktifInfo();
  const titikDalamFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);

  document.getElementById('judul-folder-aktif').innerHTML =
    `Isi Folder: ${folderInfo.nama} (<span id="jumlah-titik">${titikDalamFolder.length}</span> Titik)`;

  const ul = document.getElementById('daftar-titik');
  ul.innerHTML = '';
  layerPinAktual.clearLayers();

  semuaArsipTitik.forEach(item => {
    const isFolderIni = item.folderKey === folderInfo.folderKey;
    L.circleMarker([item.lat, item.lng], {
      radius: isFolderIni ? 8 : 6,
      fillColor: isFolderIni ? '#ef4444' : '#94a3b8',
      color: '#ffffff',
      weight: 2,
      fillOpacity: isFolderIni ? 1 : 0.75
    }).addTo(layerPinAktual).bindPopup(`<b>[${item.misi}] ${item.kode}</b><br>${item.alamat || ''}<br>${item.derajatTm || item.dms}`);
  });

  if (titikDalamFolder.length === 0) {
    ul.innerHTML = `<li class="empty-msg">Folder "<b>${folderInfo.nama}</b>" (${folderInfo.labelJenis}) masih kosong. Klik Marking GPS HP atau Input Manual untuk mulai mengisi titik.</li>`;
    return;
  }

  titikDalamFolder.forEach(item => {
    let detailHtml = '';
    for (const [k, v] of Object.entries(item.atribut)) {
      detailHtml += `<div>• <b>${k}:</b> ${v}</div>`;
    }

    const listFoto = Array.isArray(item.fotos)
      ? item.fotos
      : (item.foto ? [{ dataUrl: item.foto, namaFile: item.namaFileFoto, keterangan: 'Foto 1' }] : []);

    let galeriHtml = '';
    if (listFoto.length > 0) {
      const kartuFoto = listFoto.map((f, idx) => `
        <div class="photo-card">
          <img src="${f.dataUrl}" alt="${f.keterangan}">
          <div class="photo-card-body">
            <span><b>#${idx + 1}</b> ${f.keterangan}</span>
            <a href="${f.dataUrl}" download="${f.namaFile}" class="btn-export" style="padding:4px;font-size:10.5px;">Unduh Foto</a>
          </div>
        </div>
      `).join('');
      galeriHtml = `<div class="photo-grid" style="margin-top:8px;">${kartuFoto}</div>`;
    }

    const li = document.createElement('li');
    li.innerHTML = `
      <strong>${item.kode}</strong> — ${item.waktu} (${listFoto.length} Foto)<br>
      <small>Lokasi: ${item.alamat || '-'}<br>Koordinat: ${item.derajatTm || item.dms} (${item.lat}, ${item.lng}) | ${item.sumber}</small>
      <div style="margin-top:6px;">${detailHtml}</div>
      ${galeriHtml}
      <div class="item-actions">
        <button type="button" class="btn-delete-item" onclick="hapusTitikSatuan(${item.id}, '${item.kode}')">Hapus Titik</button>
      </div>
    `;
    ul.appendChild(li);
  });
}

muatDanRenderArsip();

// =========================================================================
// 9. EKSPOR CSV, KML, & PAKET ZIP MULTI-FOTO
// =========================================================================
function buatStringCSV(daftarData) {
  let csv = 'Folder_Kegiatan,Jenis_Survei,Kode_Stasiun,Alamat_Lokasi,Koordinat_DMS,Latitude_Desimal,Longitude_Desimal,Sumber_GPS,Waktu,Jumlah_Foto,Daftar_File_Foto,Detail_Parameter\n';
  daftarData.forEach(d => {
    const detailStr = Object.entries(d.atribut).map(([k, v]) => `${k}: ${v}`).join(' | ');
    const jmlFoto = Array.isArray(d.fotos) ? d.fotos.length : (d.foto ? 1 : 0);
    const alamatAman = (d.alamat || '-').replace(/"/g, '""');
    csv += `"${d.misi}","${d.labelJenis}","${d.kode}","${alamatAman}","${d.dms}",${d.lat},${d.lng},"${d.sumber}","${d.waktu}",${jmlFoto},"${d.namaFileFoto}","${detailStr}"\n`;
  });
  return csv;
}

function buatStringKML(daftarData, namaDokumen) {
  let placemarks = '';
  daftarData.forEach(d => {
    const detailStr = Object.entries(d.atribut).map(([k, v]) => `${k}: ${v}`).join(' | ');
    placemarks += `
    <Placemark>
      <name>${d.misi} - ${d.kode}</name>
      <description><![CDATA[Kegiatan: ${d.misi}<br>Alamat: ${d.alamat || '-'}<br>Jenis: ${d.labelJenis}<br>Koordinat: ${d.derajatTm || d.dms}<br>Sumber: ${d.sumber}<br>Waktu: ${d.waktu}<br>File Foto: ${d.namaFileFoto}<br>${detailStr}]]></description>
      <Point><coordinates>${d.lng},${d.lat},0</coordinates></Point>
    </Placemark>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${namaDokumen}</name>${placemarks}
  </Document>
</kml>`;
}

document.getElementById('btn-export-zip-folder').addEventListener('click', async function() {
  const folderInfo = dapatkanFolderAktifInfo();
  const dataFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);
  if (dataFolder.length === 0) return alert('Folder aktif masih kosong.');

  const zip = new JSZip();
  const tgl = new Date().toISOString().slice(0, 10);
  const namaSlug = folderInfo.nama.replace(/\s+/g, '_');

  zip.file(`Rekap_${namaSlug}_${tgl}.csv`, buatStringCSV(dataFolder));
  zip.file(`Titik_${namaSlug}_${tgl}.kml`, buatStringKML(dataFolder, folderInfo.nama));

  const folderFoto = zip.folder(`Foto_${namaSlug}`);
  dataFolder.forEach(d => {
    const listFoto = Array.isArray(d.fotos) ? d.fotos : (d.foto ? [{ dataUrl: d.foto, namaFile: d.namaFileFoto }] : []);
    listFoto.forEach(f => {
      folderFoto.file(f.namaFile, f.dataUrl.split(',')[1], { base64: true });
    });
  });

  const blobZip = await zip.generateAsync({ type: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blobZip);
  link.download = `Paket_${namaSlug}_${tgl}.zip`;
  link.click();
});

document.getElementById('btn-export-zip-semua').addEventListener('click', async function() {
  if (semuaArsipTitik.length === 0) return alert('Belum ada arsip data yang tersimpan.');

  const zip = new JSZip();
  const tgl = new Date().toISOString().slice(0, 10);

  zip.file(`Rekap_Gabungan_Semua_Lokasi_${tgl}.csv`, buatStringCSV(semuaArsipTitik));
  zip.file(`Titik_Gabungan_Semua_Lokasi_${tgl}.kml`, buatStringKML(semuaArsipTitik, 'Rekap Gabungan Survei LPRL Serang'));

  semuaArsipTitik.forEach(d => {
    const listFoto = Array.isArray(d.fotos) ? d.fotos : (d.foto ? [{ dataUrl: d.foto, namaFile: d.namaFileFoto }] : []);
    if (listFoto.length > 0) {
      const subFolder = zip.folder(d.misi.replace(/\s+/g, '_'));
      listFoto.forEach(f => {
        subFolder.file(f.namaFile, f.dataUrl.split(',')[1], { base64: true });
      });
    }
  });

  const blobZip = await zip.generateAsync({ type: 'blob' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blobZip);
  link.download = `Arsip_Lengkap_Survei_LPRL_${tgl}.zip`;
  link.click();
});

document.getElementById('btn-export-csv').addEventListener('click', function() {
  const folderInfo = dapatkanFolderAktifInfo();
  const dataFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);
  if (dataFolder.length === 0) return alert('Folder aktif masih kosong.');

  const blob = new Blob([buatStringCSV(dataFolder)], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `Rekap_${folderInfo.nama.replace(/\s+/g, '_')}_${new Date().toISOString().slice(0,10)}.csv`;
  link.click();
});

document.getElementById('btn-hapus-folder').addEventListener('click', async function() {
  const folderInfo = dapatkanFolderAktifInfo();
  const dataFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);
  if (dataFolder.length === 0) return alert('Folder ini sudah kosong.');

  if (confirm(`Hapus folder "${folderInfo.nama}" (${dataFolder.length} titik)? Folder lain tidak akan ikut terhapus.`)) {
    await hapusByFolderKey(folderInfo.folderKey);
    await muatDanRenderArsip();
  }
});