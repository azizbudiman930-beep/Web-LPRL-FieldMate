// =========================================================================
// 0. REGISTRASI SERVICE WORKER (PWA OFFLINE) & TOMBOL INSTALL
// =========================================================================
if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Registrasi Service Worker gagal:', err);
    });
  });
}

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
const DB_NAME = 'LPRL_FieldMate_DB_V2';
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
// 2. KONVERTER KOORDINAT CERDAS (DMS & DESIMAL SEKALI TEMPEL)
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

    return { lat: latDec, lng: lngDec, formatAsli: bersih };
  }

  const bagian = bersih.split(/[\s,;]+/).filter(Boolean);
  if (bagian.length >= 2) {
    const latVal = parseFloat(bagian[0]);
    const lngVal = parseFloat(bagian[1]);
    if (!isNaN(latVal) && !isNaN(lngVal) && Math.abs(latVal) <= 90 && Math.abs(lngVal) <= 180) {
      return { lat: latVal, lng: lngVal, formatAsli: bersih };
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

// =========================================================================
// 3. INISIALISASI PETA, GRID KOORDINAT OFFLINE, & STATUS KONEKSI
// =========================================================================
const map = L.map('map').setView([-6.15, 105.85], 10);

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  attribution: 'Tiles &copy; Esri'
}).addTo(map);

// Lapisan Grid Garis Lintang & Bujur (Penyelamat Visual Saat Offline di Tengah Laut)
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
      color: '#38bdf8',
      weight: 0.7,
      opacity: 0.35,
      dashArray: '4, 6'
    }).addTo(layerGridKoordinat);
  }
  for (let lng = startLng; lng <= endLng; lng += step) {
    L.polyline([[startLat, lng], [endLat, lng]], {
      color: '#38bdf8',
      weight: 0.7,
      opacity: 0.35,
      dashArray: '4, 6'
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
let fotoBase64Aktif = null;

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
          radius: akurasi,
          color: '#38bdf8',
          fillColor: '#0284c7',
          fillOpacity: 0.2,
          weight: 1
        }).addTo(map);

        markerPosisiSaya = L.marker([lat, lng], {
          icon: buatIkonPanah(gpsHeading),
          zIndexOffset: 1000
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
    color: jarak <= 15 ? '#22c55e' : '#ef4444',
    weight: 3,
    dashArray: '6, 8'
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

function bukaFormStasiun(lat, lng, sumber) {
  const folderInfo = dapatkanFolderAktifInfo();
  const titikDalamFolder = semuaArsipTitik.filter(t => t.folderKey === folderInfo.folderKey);

  const nomorUrut = titikDalamFolder.length + 1;
  const kode = `ST-${String(nomorUrut).padStart(2, '0')}`;
  const dms = formatDesimalKeDMS(parseFloat(lat), parseFloat(lng));
  const waktu = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) + ' WIB';

  stasiunAktif = {
    kode,
    lat,
    lng,
    dms,
    sumber,
    waktu,
    folderKey: folderInfo.folderKey,
    misi: folderInfo.nama,
    jenisSurvei: folderInfo.jenis,
    labelJenis: folderInfo.labelJenis
  };
  fotoBase64Aktif = null;
  matikanKamera();

  document.getElementById('judul-form-stasiun').innerText = `${folderInfo.nama} — Titik ${kode}`;
  document.getElementById('coord-form-stasiun').innerText = `${dms} (${lat}, ${lng})`;
  document.getElementById('preview-foto-box').classList.add('hidden');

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
}

// =========================================================================
// 7. KAMERA LIVE ALA TIMEMARK (AUTO-FIT PORTRAIT & LANDSCAPE)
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
      height: { ideal: 720 }
    },
    audio: false
  };

  try {
    streamKameraAktif = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = streamKameraAktif;
    document.getElementById('kamera-live-box').classList.remove('hidden');
    document.getElementById('preview-foto-box').classList.add('hidden');

    document.getElementById('tm-misi-stasiun').innerText = `${stasiunAktif.misi} | Titik: ${stasiunAktif.kode}`;
    document.getElementById('tm-coord').innerText = `${stasiunAktif.dms} (${stasiunAktif.lat}, ${stasiunAktif.lng})`;

    const updateJam = () => {
      const sekarang = new Date().toLocaleString('id-ID', {
        weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      }) + ' WIB';
      document.getElementById('tm-waktu').innerText = `Waktu: ${sekarang}`;
    };
    updateJam();
    intervalJamTimemark = setInterval(updateJam, 1000);
  } catch (err) {
    alert('Kamera tidak dapat diakses. Pastikan izin kamera di browser aktif. (' + err.message + ')');
  }
}

document.getElementById('btn-buka-kamera').addEventListener('click', nyalakanKameraLive);

document.getElementById('btn-ganti-kamera').addEventListener('click', function() {
  modeKameraBelakang = !modeKameraBelakang;
  nyalakanKameraLive();
});

document.getElementById('btn-foto-ulang').addEventListener('click', nyalakanKameraLive);

function gambarLencanaVektorKKP(ctx, x, y, size) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#004b87';
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, (size / 2) - 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#facc15';
  ctx.font = `bold ${Math.round(size * 0.28)}px Arial`;
  ctx.textAlign = 'center';
  ctx.fillText('KKP', x + size / 2, y + (size / 2) + 5);
  ctx.textAlign = 'left';
}

document.getElementById('btn-jepret-foto').addEventListener('click', function() {
  const videoEl = document.getElementById('video-live');
  if (!videoEl.videoWidth || !stasiunAktif) return;

  const canvas = document.getElementById('watermark-canvas');
  const ctx = canvas.getContext('2d');

  // Resolusi proporsional sesuai orientasi HP (Portrait / Landscape)
  const maxDimensi = 1080;
  const scale = Math.min(1, maxDimensi / Math.max(videoEl.videoWidth, videoEl.videoHeight));
  canvas.width = Math.round(videoEl.videoWidth * scale);
  canvas.height = Math.round(videoEl.videoHeight * scale);

  const renderKanvas = (pakaiFileLogo, imgLogoEl) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

    const isPortrait = canvas.height > canvas.width;
    const pad = Math.round(canvas.width * 0.025);
    const boxW = canvas.width - (pad * 2);
    const boxH = Math.max(88, Math.round(canvas.height * (isPortrait ? 0.14 : 0.21)));
    const boxY = canvas.height - boxH - pad;

    // Kotak latar biru dongker transparan
    ctx.fillStyle = 'rgba(0, 32, 63, 0.85)';
    ctx.fillRect(pad, boxY, boxW, boxH);

    // Garis aksen kuning di kiri kotak
    ctx.fillStyle = '#facc15';
    ctx.fillRect(pad, boxY, 5, boxH);

    // Logo KKP proporsional
    const logoSize = Math.min(boxH - 16, Math.round(boxW * 0.19));
    const logoX = pad + 10;
    const logoY = boxY + Math.round((boxH - logoSize) / 2);

    if (pakaiFileLogo && imgLogoEl) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(logoX, logoY, logoSize, logoSize);
      ctx.drawImage(imgLogoEl, logoX + 2, logoY + 2, logoSize - 4, logoSize - 4);
    } else {
      gambarLencanaVektorKKP(ctx, logoX, logoY, logoSize);
    }

    // Ruang teks tersisa di kanan logo
    const textX = logoX + logoSize + 10;
    const maxTextW = (pad + boxW) - textX - 10;

    // Fungsi otomatis mengecilkan font jika lebar teks melebihi ruang kotak
    const tulisTeksFit = (teks, yPos, fontStyle, ukuranAwal, warna) => {
      ctx.fillStyle = warna;
      let ukuran = ukuranAwal;
      ctx.font = `${fontStyle} ${ukuran}px Arial`;
      while (ctx.measureText(teks).width > maxTextW && ukuran > 7.5) {
        ukuran -= 0.5;
        ctx.font = `${fontStyle} ${ukuran}px Arial`;
      }
      ctx.fillText(teks, textX, yPos);
    };

    const waktuJepret = new Date().toLocaleString('id-ID', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }) + ' WIB';

    const baseFont = Math.max(10, Math.round(boxH * 0.14));

    tulisTeksFit('KEMENTERIAN KELAUTAN DAN PERIKANAN', boxY + Math.round(boxH * 0.22), 'bold', baseFont, '#ffffff');
    tulisTeksFit('LOKA PENATAAN RUANG LAUT SERANG', boxY + Math.round(boxH * 0.39), 'bold', Math.round(baseFont * 0.9), '#bae6fd');
    tulisTeksFit(`${stasiunAktif.misi} | Stasiun: ${stasiunAktif.kode}`, boxY + Math.round(boxH * 0.58), 'bold', Math.round(baseFont * 0.95), '#facc15');
    tulisTeksFit(`${stasiunAktif.dms} (${stasiunAktif.lat}, ${stasiunAktif.lng})`, boxY + Math.round(boxH * 0.75), 'normal', Math.round(baseFont * 0.85), '#f1f5f9');
    tulisTeksFit(`Waktu: ${waktuJepret} | ${stasiunAktif.sumber}`, boxY + Math.round(boxH * 0.91), 'normal', Math.round(baseFont * 0.82), '#cbd5e1');

    try {
      fotoBase64Aktif = canvas.toDataURL('image/jpeg', 0.80);
    } catch (e) {
      renderKanvas(false, null);
      return;
    }

    document.getElementById('preview-foto-img').src = fotoBase64Aktif;
    const btnUnduh = document.getElementById('btn-unduh-foto-langsung');
    btnUnduh.href = fotoBase64Aktif;
    btnUnduh.download = `${stasiunAktif.misi.replace(/\s+/g, '_')}_${stasiunAktif.kode}.jpg`;

    document.getElementById('preview-foto-box').classList.remove('hidden');
    matikanKamera();
  };

  if (window.location.protocol === 'file:') {
    renderKanvas(false, null);
  } else {
    const imgLogo = new Image();
    imgLogo.onload = () => renderKanvas(true, imgLogo);
    imgLogo.onerror = () => renderKanvas(false, null);
    imgLogo.src = '/logo-kkp.png';
  }
});

// =========================================================================
// 8. SIMPAN KE FOLDER KEGIATAN, HAPUS SATUAN, & RENDER ARSIP
// =========================================================================
document.getElementById('btn-simpan-stasiun').addEventListener('click', async function() {
  if (!stasiunAktif) return;

  const inputs = document.querySelectorAll('#dynamic-fields-container input');
  const atribut = {};
  inputs.forEach(inp => {
    atribut[inp.dataset.label] = inp.value || '-';
  });

  const namaFileFoto = fotoBase64Aktif
    ? `${stasiunAktif.misi.replace(/\s+/g, '_')}_${stasiunAktif.kode}.jpg`
    : 'Tidak ada foto';

  const dataLengkap = {
    ...stasiunAktif,
    atribut,
    namaFileFoto,
    foto: fotoBase64Aktif
  };

  try {
    await tambahKeDB(dataLengkap);
    stasiunAktif = null;
    fotoBase64Aktif = null;
    matikanKamera();
    document.getElementById('form-stasiun-panel').classList.add('hidden');
    await muatDanRenderArsip();
  } catch (err) {
    alert('Terjadi kesalahan saat menyimpan stasiun: ' + err.message);
  }
});

document.getElementById('btn-batal-stasiun').addEventListener('click', function() {
  stasiunAktif = null;
  fotoBase64Aktif = null;
  matikanKamera();
  document.getElementById('form-stasiun-panel').classList.add('hidden');
});

window.hapusTitikSatuan = async function(idDb, kodeStasiun) {
  if (confirm(`Hapus titik ${kodeStasiun} dari folder ini?`)) {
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
    }).addTo(layerPinAktual).bindPopup(`<b>[${item.misi}] ${item.kode}</b><br>${item.dms}<br>${item.lat}, ${item.lng}`);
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

    const fotoHtml = item.foto
      ? `<img src="${item.foto}" class="log-thumb">`
      : '';

    const btnUnduhFotoHtml = item.foto
      ? `<a href="${item.foto}" download="${item.namaFileFoto}" style="padding:6px 10px;background:#0284c7;color:#fff;border-radius:4px;font-size:12px;text-decoration:none;font-weight:bold;">Unduh Foto</a>`
      : '';

    const li = document.createElement('li');
    li.innerHTML = `
      <strong>${item.kode}</strong> — ${item.waktu}<br>
      <small>Koordinat: ${item.dms} (${item.lat}, ${item.lng}) | ${item.sumber}</small>
      <div style="margin-top:6px;">${detailHtml}</div>
      ${fotoHtml}
      <div class="item-actions">
        ${btnUnduhFotoHtml}
        <button type="button" class="btn-delete-item" onclick="hapusTitikSatuan(${item.id}, '${item.kode}')">Hapus Titik</button>
      </div>
    `;
    ul.appendChild(li);
  });
}

muatDanRenderArsip();

// =========================================================================
// 9. EKSPOR CSV, KML, & PAKET ZIP (PER FOLDER MAUPUN SEMUA FOLDER SEKALIGUS)
// =========================================================================
function buatStringCSV(daftarData) {
  let csv = 'Folder_Kegiatan,Jenis_Survei,Kode_Stasiun,Koordinat_DMS,Latitude_Desimal,Longitude_Desimal,Sumber_GPS,Waktu,Nama_File_Foto,Detail_Parameter\n';
  daftarData.forEach(d => {
    const detailStr = Object.entries(d.atribut).map(([k, v]) => `${k}: ${v}`).join(' | ');
    csv += `"${d.misi}","${d.labelJenis}","${d.kode}","${d.dms}",${d.lat},${d.lng},"${d.sumber}","${d.waktu}","${d.namaFileFoto}","${detailStr}"\n`;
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
      <description><![CDATA[Kegiatan: ${d.misi}<br>Jenis: ${d.labelJenis}<br>Koordinat DMS: ${d.dms}<br>Sumber: ${d.sumber}<br>Waktu: ${d.waktu}<br>File Foto: ${d.namaFileFoto}<br>${detailStr}]]></description>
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
    if (d.foto) {
      folderFoto.file(d.namaFileFoto, d.foto.split(',')[1], { base64: true });
    }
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
    if (d.foto) {
      const subFolder = zip.folder(d.misi.replace(/\s+/g, '_'));
      subFolder.file(d.namaFileFoto, d.foto.split(',')[1], { base64: true });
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