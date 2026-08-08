// ================================================================
// ===== INDEXEDDB DATA LAYER (ปรับปรุงให้เร็วและไม่ค้าง) =====
// ================================================================

const DB_NAME = 'PokemonTCGDB';
const DB_VERSION = 2;
const INIT_TIMEOUT = 5000;

class IndexedDBStorage {
    constructor() {
        this.db = null;
        this.isReady = false;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                reject(new Error('IndexedDB init timeout'));
            }, INIT_TIMEOUT);

            const request = indexedDB.open(DB_NAME, DB_VERSION);
            
            request.onerror = () => {
                clearTimeout(timeoutId);
                reject(request.error);
            };
            
            request.onsuccess = () => {
                clearTimeout(timeoutId);
                this.db = request.result;
                this.isReady = true;
                resolve();
            };
            
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains('products')) {
                    const productStore = db.createObjectStore('products', { keyPath: 'id' });
                    productStore.createIndex('name', 'name', { unique: false });
                    productStore.createIndex('element', 'element', { unique: false });
                    productStore.createIndex('type', 'type', { unique: false });
                    productStore.createIndex('level', 'level', { unique: false });
                }
                if (!db.objectStoreNames.contains('orders')) {
                    const orderStore = db.createObjectStore('orders', { keyPath: 'id' });
                    orderStore.createIndex('date', 'date', { unique: false });
                    orderStore.createIndex('customerName', 'customerName', { unique: false });
                }
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains('elements')) {
                    db.createObjectStore('elements', { keyPath: 'name' });
                }
                if (!db.objectStoreNames.contains('types')) {
                    db.createObjectStore('types', { keyPath: 'name' });
                }
                if (!db.objectStoreNames.contains('levels')) {
                    db.createObjectStore('levels', { keyPath: 'name' });
                }
            };
        });
    }

    async loadAllData() {
        if (!this.isReady) await this.init();
        const stores = ['products', 'orders', 'elements', 'types', 'levels', 'settings'];
        const results = await Promise.all(stores.map(store => this.getAll(store)));
        const [products, orders, elements, types, levels, settingsArr] = results;
        const settings = settingsArr.find(s => s.key === 'settings')?.value || null;
        const lastBackup = settingsArr.find(s => s.key === 'lastBackup')?.value || null;
        return {
            products: products || [],
            orders: orders || [],
            elements: (elements || []).map(e => e.name),
            types: (types || []).map(t => t.name),
            levels: (levels || []).map(l => l.name),
            settings,
            lastBackup
        };
    }

    async getAll(store) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(store, 'readonly');
            const objectStore = transaction.objectStore(store);
            const request = objectStore.getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async put(store, data) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(store, 'readwrite');
            const objectStore = transaction.objectStore(store);
            const request = objectStore.put(data);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async clear(store) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(store, 'readwrite');
            const objectStore = transaction.objectStore(store);
            const request = objectStore.clear();
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async saveFullData(data) {
        if (!this.isReady) await this.init();
        await Promise.all([
            this.clear('products'),
            this.clear('orders'),
            this.clear('elements'),
            this.clear('types'),
            this.clear('levels'),
        ]);
        const batchSize = 100;
        for (let i = 0; i < data.products.length; i += batchSize) {
            const batch = data.products.slice(i, i + batchSize);
            const transaction = this.db.transaction('products', 'readwrite');
            const store = transaction.objectStore('products');
            for (const product of batch) {
                store.put(product);
            }
            await new Promise((resolve, reject) => {
                transaction.oncomplete = resolve;
                transaction.onerror = () => reject(transaction.error);
            });
        }
        for (const order of data.orders) {
            await this.put('orders', order);
        }
        for (const element of data.elements) {
            await this.put('elements', { name: element });
        }
        for (const type of data.types) {
            await this.put('types', { name: type });
        }
        for (const level of data.levels) {
            await this.put('levels', { name: level });
        }
        await this.put('settings', { key: 'settings', value: data.settings });
        await this.put('settings', { key: 'lastBackup', value: data.lastBackup });
    }

    async getStorageUsage() {
        let total = 0;
        const stores = ['products', 'orders', 'elements', 'types', 'levels', 'settings'];
        for (const store of stores) {
            const data = await this.getAll(store);
            total += new Blob([JSON.stringify(data)]).size;
        }
        return total;
    }

    async hasData() {
        const products = await this.getAll('products');
        const orders = await this.getAll('orders');
        const settings = await this.get('settings', 'settings');
        return products.length > 0 || orders.length > 0 || (settings && settings.value);
    }

    async get(store, id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(store, 'readonly');
            const objectStore = transaction.objectStore(store);
            const request = objectStore.get(id);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
}

// ================================================================
// ===== LOCALSTORAGE FALLBACK =====
// ================================================================

const BACKUP_KEY = 'PokemonTCGBackup';

function saveToLocalStorageBackup(data) {
    try {
        localStorage.setItem(BACKUP_KEY, JSON.stringify(data));
    } catch (e) {}
}

function loadFromLocalStorageBackup() {
    try {
        const raw = localStorage.getItem(BACKUP_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed.products && parsed.orders && parsed.elements) return parsed;
        return null;
    } catch (e) {
        return null;
    }
}

// ================================================================
// ===== DEFAULT DATA (ไม่มี stock) =====
// ================================================================

const defaultData = {
    elements: ['ไฟฟ้า', 'ไฟ', 'พลังจิต', 'ปกติ', 'น้ำ', 'หญ้า', 'ต่อสู้', 'มืด', 'เหล็ก', 'นางฟ้า'],
    types: ['Basic', 'Stage 1', 'Stage 2', 'V', 'VMAX', 'GX', 'EX', 'Radiant'],
    levels: ['Common', 'Uncommon', 'Rare', 'Holo Rare', 'Reverse Holo', 'Secret Rare'],
    products: [
        { id: 1, name: 'Pikachu', element: 'ไฟฟ้า', type: 'Basic', level: 'Rare', price: 500, image: '' },
        { id: 2, name: 'Charizard', element: 'ไฟ', type: 'Stage 2', level: 'Secret Rare', price: 2000, image: '' },
        { id: 3, name: 'Mewtwo', element: 'พลังจิต', type: 'Basic', level: 'Holo Rare', price: 1500, image: '' },
        { id: 4, name: 'Eevee', element: 'ปกติ', type: 'Basic', level: 'Common', price: 300, image: '' },
        { id: 5, name: 'Gengar', element: 'พลังจิต', type: 'Stage 2', level: 'Rare', price: 1200, image: '' },
        { id: 6, name: 'Dragonite', element: 'ปกติ', type: 'Stage 2', level: 'Holo Rare', price: 1800, image: '' },
        { id: 7, name: 'Lucario', element: 'ต่อสู้', type: 'Stage 1', level: 'Rare', price: 900, image: '' },
        { id: 8, name: 'Rayquaza', element: 'น้ำ', type: 'Basic', level: 'V', price: 2500, image: '' },
        { id: 9, name: 'Gardevoir', element: 'พลังจิต', type: 'Stage 2', level: 'Holo Rare', price: 1100, image: '' },
        { id: 10, name: 'Umbreon', element: 'มืด', type: 'Stage 1', level: 'Secret Rare', price: 2200, image: '' }
    ],
    orders: [],
    settings: {
        shopName: 'ร้านการ์ดโปเกมอน',
        logo: '',
        primaryColor: '#FF85A2',
        secondaryColor: '#A78BFA',
        billHeader: 'ขอบคุณที่ใช้บริการ',
        billFooter: 'สินค้าทุกชิ้นเป็นของแท้ 100%',
        autoBackupEnabled: false,
        autoBackupInterval: 10
    },
    lastBackup: null
};

// ================================================================
// ===== DATA GLOBAL =====
// ================================================================

let data = {};
let cart = [];
let autoBackupTimer = null;
let db = new IndexedDBStorage();
let showFullHistory = false;
let topProductsLimit = 5;

// ================================================================
// ===== TOAST SYSTEM =====
// ================================================================

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle', warning: 'fa-exclamation-triangle' };
    toast.innerHTML = `<i class="fas ${icons[type] || icons.info}"></i> ${message}`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}

// ================================================================
// ===== MODAL SYSTEM =====
// ================================================================

let modalCallback = null;

function showModal(title, html, callback) {
    const overlay = document.getElementById('modalOverlay');
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = html;
    overlay.classList.add('show');
    modalCallback = callback || null;
}

function closeModal() {
    document.getElementById('modalOverlay').classList.remove('show');
    if (modalCallback) {
        const cb = modalCallback;
        modalCallback = null;
        cb(false);
    }
}

document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('modalOverlay').addEventListener('click', (e) => {
    if (e.target === document.getElementById('modalOverlay')) closeModal();
});

function confirmAction(title, message, onConfirm) {
    showModal(title, `
        <p style="margin-bottom:16px;color:#334155;font-weight:600;">${message}</p>
        <div class="flex gap-8">
            <button class="btn btn-danger" id="confirmYes"><i class="fas fa-check"></i> ยืนยัน</button>
            <button class="btn btn-secondary" id="confirmNo"><i class="fas fa-times"></i> ยกเลิก</button>
        </div>
    `, (result) => {
        if (result === true && onConfirm) onConfirm();
    });
    document.getElementById('confirmYes').addEventListener('click', () => {
        if (modalCallback) { modalCallback(true); }
        closeModal();
    });
    document.getElementById('confirmNo').addEventListener('click', () => {
        if (modalCallback) { modalCallback(false); }
        closeModal();
    });
}

// ================================================================
// ===== UTILITY =====
// ================================================================

function generateId() {
    return Date.now() + Math.floor(Math.random() * 1000);
}

function getNextOrderId() {
    const prefix = 'ORD-';
    const num = data.orders.length + 1;
    return prefix + String(num).padStart(4, '0');
}

// ================================================================
// ===== คำนวณค่าส่งสุทธิ (สำหรับรายงาน) =====
// ================================================================

function getShippingProfit(order) {
    // ค่าส่งที่เก็บจากลูกค้า (50)
    const baseShipping = order.shipping || 50;
    // ค่าส่งจริงที่จ่ายไป (ถ้ากรอก)
    const actualShipping = order.actualShipping;
    // ถ้ามีค่าส่งจริง ให้คืนส่วนต่าง (กำไร/ขาดทุน)
    if (actualShipping !== undefined && actualShipping !== null && !isNaN(actualShipping) && actualShipping >= 0) {
        return baseShipping - actualShipping; // 50 - 38 = 12 (กำไร)
    }
    return 0; // ยังไม่มีการบันทึกค่าส่งจริง
}

// ================================================================
// ===== RENDER FUNCTIONS =====
// ================================================================

function renderPOS() {
    const search = document.getElementById('posSearch').value.toLowerCase();
    const element = document.getElementById('posElement').value;
    const type = document.getElementById('posType').value;
    const level = document.getElementById('posLevel').value;

    let products = data.products.filter(p => {
        const matchSearch = p.name.toLowerCase().includes(search);
        const matchElement = !element || p.element === element;
        const matchType = !type || p.type === type;
        const matchLevel = !level || p.level === level;
        return matchSearch && matchElement && matchType && matchLevel;
    });

    const grid = document.getElementById('posGrid');
    grid.innerHTML = products.map(p => `
        <div class="product-card">
            <img src="${p.image || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'200\'%3E%3Crect width=\'200\' height=\'200\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'50\' y=\'110\' font-family=\'Arial\' font-size=\'18\' fill=\'%23999\'%3ENo Image%3C/text%3E%3C/svg%3E'}" 
                 alt="${p.name}" class="product-img" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'200\'%3E%3Crect width=\'200\' height=\'200\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'50\' y=\'110\' font-family=\'Arial\' font-size=\'18\' fill=\'%23999\'%3ENo Image%3C/text%3E%3C/svg%3E'">
            <div class="product-info">
                <div class="product-name">${p.name}</div>
                <div class="product-type"><span>${p.element}</span><span>${p.type}</span></div>
                <div class="product-price">${p.price.toLocaleString()} บาท</div>
                <button class="btn btn-primary" onclick="addToCart(${p.id})" style="width:100%;margin-top:6px;">
                    <i class="fas fa-plus"></i> เพิ่มลงตะกร้า
                </button>
            </div>
        </div>
    `).join('');
    
    renderCart();
}

function renderCart() {
    const container = document.getElementById('cartItems');
    if (cart.length === 0) {
        container.innerHTML = '<p style="color:#64748b;text-align:center;padding:20px 0;font-weight:600;">ยังไม่มีสินค้าในตะกร้า</p>';
        updateCartTotals();
        return;
    }

    container.innerHTML = cart.map(item => {
        const product = data.products.find(p => p.id === item.productId);
        if (!product) return '';
        const total = product.price * item.quantity;
        return `
            <div class="cart-item">
                <img src="${product.image || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'50\' height=\'50\'%3E%3Crect width=\'50\' height=\'50\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'8\' y=\'30\' font-family=\'Arial\' font-size=\'12\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'}" 
                     alt="${product.name}" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'50\' height=\'50\'%3E%3Crect width=\'50\' height=\'50\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'8\' y=\'30\' font-family=\'Arial\' font-size=\'12\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'">
                <div class="item-details">
                    <div class="name">${product.name}</div>
                    <div style="color:#475569;">${product.price.toLocaleString()} บาท × ${item.quantity}</div>
                </div>
                <div style="font-weight:700;color:#1d4ed8;">${total.toLocaleString()}</div>
                <div class="qty-control">
                    <button onclick="updateCartItem(${product.id}, -1)">-</button>
                    <span>${item.quantity}</span>
                    <button onclick="updateCartItem(${product.id}, 1)">+</button>
                </div>
            </div>
        `;
    }).join('');

    updateCartTotals();
}

function updateCartTotals() {
    const subtotal = cart.reduce((sum, item) => {
        const p = data.products.find(pr => pr.id === item.productId);
        return sum + (p ? p.price * item.quantity : 0);
    }, 0);

    const shipping = subtotal > 0 ? 50 : 0;
    const discount = parseFloat(document.getElementById('discountInput').value) || 0;
    const total = Math.max(0, subtotal + shipping - discount);
    const received = parseFloat(document.getElementById('cashReceived').value) || 0;
    const change = Math.max(0, received - total);

    document.getElementById('cartSubtotal').textContent = subtotal.toLocaleString();
    document.getElementById('cartShipping').textContent = shipping.toLocaleString();
    document.getElementById('cartDiscount').textContent = discount.toLocaleString();
    document.getElementById('cartTotal').textContent = total.toLocaleString();
    document.getElementById('changeAmount').textContent = change.toLocaleString();
}

// ================================================================
// ===== CART FUNCTIONS =====
// ================================================================

function addToCart(productId) {
    const product = data.products.find(p => p.id === productId);
    if (!product) return;
    const existing = cart.find(c => c.productId === productId);
    if (existing) {
        existing.quantity++;
    } else {
        cart.push({ productId, quantity: 1 });
    }
    renderCart();
    renderPOS();
    showToast(`เพิ่ม ${product.name} ลงตะกร้า`, 'success');
}

function updateCartItem(productId, delta) {
    const item = cart.find(c => c.productId === productId);
    if (!item) return;
    const newQty = item.quantity + delta;
    if (newQty <= 0) {
        cart = cart.filter(c => c.productId !== productId);
    } else {
        item.quantity = newQty;
    }
    renderCart();
    renderPOS();
}

// ================================================================
// ===== ORDER FUNCTIONS =====
// ================================================================

function confirmOrder() {
    if (cart.length === 0) {
        showToast('ไม่มีสินค้าในตะกร้า', 'error');
        return;
    }

    const customerName = document.getElementById('customerName').value.trim();
    if (!customerName) {
        showToast('กรุณากรอกชื่อลูกค้า', 'error');
        return;
    }

    const subtotal = cart.reduce((sum, item) => {
        const p = data.products.find(pr => pr.id === item.productId);
        return sum + (p ? p.price * item.quantity : 0);
    }, 0);
    const shipping = subtotal > 0 ? 50 : 0;
    const discount = parseFloat(document.getElementById('discountInput').value) || 0;
    const total = subtotal + shipping - discount;
    const note = document.getElementById('orderNote').value || '';

    const order = {
        id: getNextOrderId(),
        date: new Date().toISOString(),
        customerName,
        items: cart.map(item => {
            const p = data.products.find(pr => pr.id === item.productId);
            return {
                productId: item.productId,
                name: p?.name || 'ไม่พบ',
                quantity: item.quantity,
                price: p?.price || 0,
                image: p?.image || ''
            };
        }),
        subtotal,
        shipping, // เก็บค่าส่งที่เก็บจากลูกค้า (50)
        discount,
        total,
        note,
        status: 'completed',
        returned: false,
        returnDate: null,
        trackingNumber: null,
        actualShipping: null // ค่าส่งจริง (จะมาแก้ไขทีหลัง)
    };

    data.orders.unshift(order);
    saveData();
    cart = [];
    renderAll();
    showToast(`ออเดอร์ ${order.id} สำเร็จ!`, 'success');
}

function generateBill(orderData = null) {
    let order;
    if (orderData) {
        order = orderData;
    } else if (cart.length === 0) {
        showToast('ไม่มีสินค้าในตะกร้า', 'error');
        return;
    } else {
        const customerName = document.getElementById('customerName').value.trim() || 'ลูกค้า';
        const subtotal = cart.reduce((sum, item) => {
            const p = data.products.find(pr => pr.id === item.productId);
            return sum + (p ? p.price * item.quantity : 0);
        }, 0);
        const shipping = subtotal > 0 ? 50 : 0;
        const discount = parseFloat(document.getElementById('discountInput').value) || 0;
        const total = subtotal + shipping - discount;
        const note = document.getElementById('orderNote').value || '';

        order = {
            id: getNextOrderId(),
            date: new Date().toISOString(),
            customerName,
            items: cart.map(item => {
                const p = data.products.find(pr => pr.id === item.productId);
                return {
                    productId: item.productId,
                    name: p?.name || 'ไม่พบ',
                    quantity: item.quantity,
                    price: p?.price || 0,
                    image: p?.image || ''
                };
            }),
            subtotal,
            shipping,
            discount,
            total,
            note,
            status: 'preview',
            trackingNumber: null,
            actualShipping: null
        };
    }

    // ===== ใช้ค่าส่งที่เก็บจากลูกค้า (50) เสมอ =====
    const displayShipping = order.shipping || 50;
    const total = order.subtotal + displayShipping - order.discount;

    const settings = data.settings;
    const billHTML = `
        <div id="billContainer" style="padding:40px;max-width:600px;margin:0 auto;background:white;border-radius:16px;box-shadow:0 4px 30px rgba(0,0,0,0.15);font-family:'Prompt',sans-serif;color:#0f172a;">
            <div style="text-align:center;border-bottom:3px solid ${settings.primaryColor};padding-bottom:16px;margin-bottom:16px;">
                ${settings.logo ? `<img src="${settings.logo}" style="max-height:80px;margin-bottom:8px;">` : ''}
                <h2 style="color:${settings.primaryColor};font-size:24px;margin:4px 0;">${settings.shopName || 'ร้านการ์ดโปเกมอน'}</h2>
                <p style="color:#475569;font-size:14px;">${settings.billHeader || ''}</p>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:14px;color:#334155;margin-bottom:12px;">
                <span><strong>เลข:</strong> ${order.id}</span>
                <span><strong>วันที่:</strong> ${new Date(order.date).toLocaleString('th-TH')}</span>
            </div>
            <div style="margin-bottom:12px;font-size:14px;color:#0f172a;"><strong>ลูกค้า:</strong> ${order.customerName}</div>
            <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:12px;">
                <thead>
                    <tr style="background:${settings.primaryColor}22;color:#0f172a;">
                        <th style="padding:8px;text-align:left;">รายการ</th>
                        <th style="padding:8px;text-align:center;">จำนวน</th>
                        <th style="padding:8px;text-align:right;">ราคา</th>
                        <th style="padding:8px;text-align:right;">รวม</th>
                    </tr>
                </thead>
                <tbody>
                    ${order.items.map(item => `
                        <tr>
                            <td style="padding:6px 8px;display:flex;align-items:center;gap:8px;">
                                ${item.image ? `<img src="${item.image}" style="width:30px;height:30px;object-fit:contain;border-radius:4px;">` : ''}
                                ${item.name}
                            </td>
                            <td style="padding:6px 8px;text-align:center;">${item.quantity}</td>
                            <td style="padding:6px 8px;text-align:right;">${item.price.toLocaleString()}</td>
                            <td style="padding:6px 8px;text-align:right;">${(item.quantity * item.price).toLocaleString()}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
            <div style="border-top:2px solid #e2e8f0;padding-top:12px;font-size:16px;">
                <div style="display:flex;justify-content:space-between;padding:4px 0;"><span>ยอดรวมสินค้า</span><span>${order.subtotal.toLocaleString()} บาท</span></div>
                <div style="display:flex;justify-content:space-between;padding:4px 0;color:#0f172a;">
                    <span>ค่าจัดส่ง</span>
                    <span>${displayShipping.toLocaleString()} บาท</span>
                </div>
                ${order.discount > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;color:#dc2626;"><span>ส่วนลด</span><span>-${order.discount.toLocaleString()} บาท</span></div>` : ''}
                <div style="display:flex;justify-content:space-between;padding:8px 0;font-size:22px;font-weight:700;color:${settings.primaryColor};border-top:3px solid ${settings.primaryColor};margin-top:4px;">
                    <span>ยอดสุทธิ</span>
                    <span>${total.toLocaleString()} บาท</span>
                </div>
            </div>
            ${order.note ? `<div style="margin-top:12px;padding:8px;background:#f8fafc;border-radius:8px;font-size:14px;color:#475569;">📝 ${order.note}</div>` : ''}
            ${order.trackingNumber ? `<div style="margin-top:8px;font-size:14px;color:#475569;">📦 เลขพัสดุ: ${order.trackingNumber}</div>` : ''}
            <div style="text-align:center;margin-top:16px;padding-top:12px;border-top:2px solid #e2e8f0;font-size:12px;color:#64748b;">
                ${settings.billFooter || 'ขอบคุณที่ใช้บริการ'}
            </div>
        </div>
    `;

    showModal('บิลสินค้า', billHTML, () => {});

    const body = document.getElementById('modalBody');
    const btnContainer = document.createElement('div');
    btnContainer.className = 'flex gap-8 mt-12';
    btnContainer.innerHTML = `
        <button class="btn btn-primary" id="downloadPngBtn"><i class="fas fa-file-image"></i> ดาวน์โหลด PNG</button>
        <button class="btn btn-success" id="downloadPdfBtn"><i class="fas fa-file-pdf"></i> พิมพ์ / PDF</button>
    `;
    body.appendChild(btnContainer);

    document.getElementById('downloadPngBtn').addEventListener('click', async () => {
        const el = document.getElementById('billContainer');
        if (!el) return;
        const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff' });
        const link = document.createElement('a');
        link.download = `bill-${order.id}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        showToast('ดาวน์โหลด PNG สำเร็จ', 'success');
    });

    document.getElementById('downloadPdfBtn').addEventListener('click', () => {
        window.print();
    });
}

// ================================================================
// ===== INVENTORY FUNCTIONS =====
// ================================================================

function renderInventory() {
    populateSelectOptions('inventoryElement', data.elements);
    populateSelectOptions('inventoryType', data.types);
    populateSelectOptions('inventoryLevel', data.levels);

    const search = document.getElementById('inventorySearch').value.toLowerCase();
    const element = document.getElementById('inventoryElement').value;
    const type = document.getElementById('inventoryType').value;
    const level = document.getElementById('inventoryLevel').value;

    let products = data.products.filter(p => {
        const matchSearch = p.name.toLowerCase().includes(search);
        const matchElement = !element || p.element === element;
        const matchType = !type || p.type === type;
        const matchLevel = !level || p.level === level;
        return matchSearch && matchElement && matchType && matchLevel;
    });

    const tbody = document.getElementById('inventoryTableBody');
    tbody.innerHTML = products.map(p => `
        <tr>
            <td><img src="${p.image || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'50\' height=\'50\'%3E%3Crect width=\'50\' height=\'50\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'8\' y=\'30\' font-family=\'Arial\' font-size=\'12\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'}" class="product-thumb" onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'50\' height=\'50\'%3E%3Crect width=\'50\' height=\'50\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'8\' y=\'30\' font-family=\'Arial\' font-size=\'12\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'"></td>
            <td><strong>${p.name}</strong></td>
            <td>${p.element}</td>
            <td>${p.type}</td>
            <td>${p.level}</td>
            <td>${p.price.toLocaleString()}</td>
            <td>
                <button class="btn btn-primary" style="padding:4px 12px;font-size:12px;" onclick="editProduct(${p.id})"><i class="fas fa-edit"></i></button>
                <button class="btn btn-danger" style="padding:4px 12px;font-size:12px;" onclick="deleteProduct(${p.id})"><i class="fas fa-trash"></i></button>
            </td>
        </tr>
    `).join('');

    renderFilterManagement();
}

function renderFilterManagement() {
    document.getElementById('elementList').innerHTML = data.elements.map(e => `
        <span style="background:#e2e8f0;color:#0f172a;padding:4px 12px;border-radius:12px;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
            ${e}
            <button onclick="deleteFilter('element','${e}')" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:14px;">&times;</button>
        </span>
    `).join('');

    document.getElementById('typeList').innerHTML = data.types.map(t => `
        <span style="background:#e2e8f0;color:#0f172a;padding:4px 12px;border-radius:12px;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
            ${t}
            <button onclick="deleteFilter('type','${t}')" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:14px;">&times;</button>
        </span>
    `).join('');

    document.getElementById('levelList').innerHTML = data.levels.map(l => `
        <span style="background:#e2e8f0;color:#0f172a;padding:4px 12px;border-radius:12px;display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;">
            ${l}
            <button onclick="deleteFilter('level','${l}')" style="background:none;border:none;color:#dc2626;cursor:pointer;font-size:14px;">&times;</button>
        </span>
    `).join('');
}

function addProduct() {
    const name = document.getElementById('addProductName').value.trim();
    const element = document.getElementById('addProductElement').value;
    const type = document.getElementById('addProductType').value;
    const level = document.getElementById('addProductLevel').value;
    const price = parseFloat(document.getElementById('addProductPrice').value);
    const image = document.getElementById('addImagePreview').src;

    if (!name) { showToast('กรุณากรอกชื่อสินค้า', 'error'); return; }
    if (!element) { showToast('กรุณาเลือกธาตุ', 'error'); return; }
    if (!type) { showToast('กรุณาเลือกประเภท', 'error'); return; }
    if (!level) { showToast('กรุณาเลือกระดับ', 'error'); return; }
    if (isNaN(price) || price < 0) { showToast('กรุณากรอกราคาให้ถูกต้อง', 'error'); return; }

    const product = {
        id: generateId(),
        name,
        element,
        type,
        level,
        price,
        image: image && image !== 'data:,' && !image.includes('No Image') ? image : ''
    };

    data.products.push(product);
    saveData();
    renderAll();
    clearAddForm();
    showToast(`เพิ่มสินค้า ${name} สำเร็จ`, 'success');
}

function clearAddForm() {
    document.getElementById('addProductName').value = '';
    document.getElementById('addProductPrice').value = '';
    document.getElementById('addImagePreview').src = '';
    document.getElementById('addImagePreview').style.display = 'none';
}

function editProduct(id) {
    const product = data.products.find(p => p.id === id);
    if (!product) return;

    const html = `
        <div class="form-group"><label>ชื่อสินค้า</label><input type="text" id="editProductName" value="${product.name}"></div>
        <div class="form-group"><label>ธาตุ</label><select id="editProductElement">${data.elements.map(e => `<option ${e === product.element ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
        <div class="form-group"><label>ประเภท</label><select id="editProductType">${data.types.map(t => `<option ${t === product.type ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="form-group"><label>ระดับ</label><select id="editProductLevel">${data.levels.map(l => `<option ${l === product.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="form-group"><label>ราคา (บาท)</label><input type="number" id="editProductPrice" value="${product.price}" min="0"></div>
        <div class="form-group">
            <label>รูปภาพ</label>
            <div class="drop-zone" id="editDropZone">
                <i class="fas fa-cloud-upload-alt" style="font-size:32px;color:#1e293b;"></i>
                <p>ลากรูปมาวางที่นี่ หรือคลิกเพื่อเปลี่ยน</p>
                <input type="file" id="editImageInput" accept="image/*" style="display:none;">
                <img id="editImagePreview" src="${product.image || ''}" style="max-width:200px;max-height:200px;border-radius:12px;margin-top:8px;${!product.image ? 'display:none;' : ''}">
            </div>
        </div>
        <button class="btn btn-success" id="saveEditBtn"><i class="fas fa-save"></i> บันทึกการแก้ไข</button>
    `;

    showModal('แก้ไขสินค้า', html, () => {});
    
    setupDropZone('editDropZone', 'editImageInput', 'editImagePreview');
    
    document.getElementById('saveEditBtn').addEventListener('click', () => {
        const name = document.getElementById('editProductName').value.trim();
        const element = document.getElementById('editProductElement').value;
        const type = document.getElementById('editProductType').value;
        const level = document.getElementById('editProductLevel').value;
        const price = parseFloat(document.getElementById('editProductPrice').value);
        const image = document.getElementById('editImagePreview').src;

        if (!name) { showToast('กรุณากรอกชื่อสินค้า', 'error'); return; }
        if (isNaN(price) || price < 0) { showToast('กรุณากรอกราคาให้ถูกต้อง', 'error'); return; }

        product.name = name;
        product.element = element;
        product.type = type;
        product.level = level;
        product.price = price;
        if (image && image !== 'data:,' && !image.includes('No Image')) {
            product.image = image;
        }

        saveData();
        renderAll();
        closeModal();
        showToast(`อัปเดตสินค้า ${name} สำเร็จ`, 'success');
    });
}

function deleteProduct(id) {
    const product = data.products.find(p => p.id === id);
    if (!product) return;
    confirmAction('ยืนยันการลบ', `คุณแน่ใจหรือไม่ที่จะลบสินค้า "${product.name}"?`, () => {
        data.products = data.products.filter(p => p.id !== id);
        saveData();
        renderAll();
        showToast(`ลบสินค้า ${product.name} สำเร็จ`, 'success');
    });
}

// ================================================================
// ===== FILTER MANAGEMENT =====
// ================================================================

function addFilter(type) {
    const inputMap = { element: 'newElement', type: 'newType', level: 'newLevel' };
    const listMap = { element: 'elements', type: 'types', level: 'levels' };
    const input = document.getElementById(inputMap[type]);
    const value = input.value.trim();
    if (!value) { showToast('กรุณากรอกชื่อ', 'error'); return; }
    if (data[listMap[type]].includes(value)) {
        showToast('ชื่อนี้มีอยู่แล้ว', 'error');
        return;
    }
    data[listMap[type]].push(value);
    saveData();
    renderAll();
    input.value = '';
    showToast(`เพิ่ม ${type} "${value}" สำเร็จ`, 'success');
}

function deleteFilter(type, value) {
    const listMap = { element: 'elements', type: 'types', level: 'levels' };
    const labelMap = { element: 'ธาตุ', type: 'ประเภท', level: 'ระดับ' };
    const used = data.products.some(p => p[type] === value);
    if (used) {
        showToast(`ไม่สามารถลบได้ มีสินค้าที่ใช้ ${labelMap[type]} นี้อยู่`, 'error');
        return;
    }
    confirmAction('ยืนยันการลบ', `คุณแน่ใจหรือไม่ที่จะลบ ${labelMap[type]} "${value}"?`, () => {
        data[listMap[type]] = data[listMap[type]].filter(v => v !== value);
        saveData();
        renderAll();
        showToast(`ลบ ${labelMap[type]} "${value}" สำเร็จ`, 'success');
    });
}

// ================================================================
// ===== DASHBOARD FUNCTIONS =====
// ================================================================

function renderDashboard() {
    const orders = data.orders;
    const totalOrders = orders.length;
    const totalRevenue = orders.reduce((sum, o) => sum + o.total, 0);
    const totalItems = orders.reduce((sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0), 0);

    // Today
    const today = new Date().toISOString().split('T')[0];
    const todayOrders = orders.filter(o => o.date.startsWith(today));
    const todayRevenue = todayOrders.reduce((sum, o) => sum + o.total, 0);

    document.getElementById('kpiOrders').textContent = totalOrders;
    document.getElementById('kpiRevenue').textContent = totalRevenue.toLocaleString();
    document.getElementById('kpiItems').textContent = totalItems;
    document.getElementById('kpiTodayOrders').textContent = todayOrders.length;
    document.getElementById('kpiTodayRevenue').textContent = todayRevenue.toLocaleString();

    // สินค้าขายดี (ตามจำนวนที่เลือก)
    const productSales = {};
    orders.forEach(o => {
        o.items.forEach(item => {
            if (!productSales[item.productId]) {
                const product = data.products.find(p => p.id === item.productId);
                const image = product ? product.image : (item.image || '');
                productSales[item.productId] = {
                    name: item.name,
                    qty: 0,
                    total: 0,
                    image: image
                };
            }
            productSales[item.productId].qty += item.quantity;
            productSales[item.productId].total += item.price * item.quantity;
        });
    });
    const topProducts = Object.values(productSales)
        .sort((a, b) => b.qty - a.qty)
        .slice(0, topProductsLimit);

    const topList = document.getElementById('topProductsList');
    if (topProducts.length === 0) {
        topList.innerHTML = '<p class="text-muted">ยังไม่มีข้อมูลการขาย</p>';
    } else {
        topList.innerHTML = topProducts.map((p, i) => `
            <div class="top-product-item">
                <span class="rank">#${i + 1}</span>
                <img src="${p.image || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'60\' height=\'60\'%3E%3Crect width=\'60\' height=\'60\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'10\' y=\'35\' font-family=\'Arial\' font-size=\'14\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'}" 
                     alt="${p.name}" class="top-product-img" 
                     onerror="this.src='data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'60\' height=\'60\'%3E%3Crect width=\'60\' height=\'60\' fill=\'%23f0f0f0\'/%3E%3Ctext x=\'10\' y=\'35\' font-family=\'Arial\' font-size=\'14\' fill=\'%23999\'%3ENo%3C/text%3E%3C/svg%3E'">
                <span class="name">${p.name}</span>
                <span class="qty">ขายไป ${p.qty} ชิ้น</span>
                <span class="total">${p.total.toLocaleString()} บาท</span>
            </div>
        `).join('');
    }

    // ออเดอร์ล่าสุด 5 รายการ
    const recentOrders = orders.slice(0, 5);
    const recentList = document.getElementById('recentOrdersList');
    if (recentOrders.length === 0) {
        recentList.innerHTML = '<p class="text-muted">ยังไม่มีออเดอร์</p>';
    } else {
        recentList.innerHTML = recentOrders.map(o => `
            <div class="recent-order-item">
                <span class="id">${o.id}</span>
                <span class="customer">${o.customerName}</span>
                <span class="items">${o.items.reduce((s, i) => s + i.quantity, 0)} ชิ้น</span>
                <span class="total">${o.total.toLocaleString()} บาท</span>
                <span class="date">${new Date(o.date).toLocaleString('th-TH', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
        `).join('');
    }

    if (showFullHistory) {
        renderFullHistory();
    }
}

function changeTopProductsLimit(limit) {
    topProductsLimit = parseInt(limit);
    renderDashboard();
}

function renderFullHistory() {
    const list = document.getElementById('orderHistoryList');
    if (data.orders.length === 0) {
        list.innerHTML = '<p style="text-align:center;color:#64748b;padding:40px 0;font-weight:600;">ยังไม่มีประวัติการสั่งซื้อ</p>';
        return;
    }

    list.innerHTML = data.orders.map(order => {
        const profit = getShippingProfit(order);
        return `
            <div class="order-card">
                <div class="order-header">
                    <span class="order-id">${order.id}</span>
                    <span>${new Date(order.date).toLocaleString('th-TH')}</span>
                    <span><strong>${order.customerName}</strong></span>
                    <span style="color:#16a34a;font-weight:700;">${order.total.toLocaleString()} บาท</span>
                    <span style="background:${order.returned ? '#fee2e2' : '#dcfce7'};color:${order.returned ? '#dc2626' : '#15803d'};padding:2px 12px;border-radius:12px;font-size:13px;font-weight:600;">${order.returned ? 'คืนแล้ว' : (order.status || 'completed')}</span>
                </div>
                <div class="order-items">
                    ${order.items.map(item => `<span class="item-tag">${item.name} × ${item.quantity}</span>`).join('')}
                </div>
                <div style="margin-top:4px;font-size:13px;color:#64748b;">
                    ${order.trackingNumber ? `<span>📦 Tracking: ${order.trackingNumber}</span>` : ''}
                    ${order.actualShipping !== undefined && order.actualShipping !== null && order.actualShipping > 0 ? 
                        `<span style="margin-left:12px;">💰 ค่าส่งจริง: ${order.actualShipping} บาท (เก็บ 50 บาท, กำไรค่าส่ง ${profit} บาท)</span>` : 
                        `<span style="margin-left:12px;color:#94a3b8;">ยังไม่ได้บันทึกค่าส่งจริง</span>`}
                </div>
                <div class="flex gap-8 mt-12">
                    <button class="btn btn-primary" style="padding:4px 14px;font-size:12px;" onclick="editOrder('${order.id}')"><i class="fas fa-edit"></i> แก้ไข</button>
                    <button class="btn btn-success" style="padding:4px 14px;font-size:12px;" onclick="viewOrderBill('${order.id}')"><i class="fas fa-file-image"></i> ดูบิล</button>
                    <button class="btn btn-warning" style="padding:4px 14px;font-size:12px;" onclick="returnOrder('${order.id}')" ${order.returned ? 'disabled' : ''}><i class="fas fa-undo"></i> ${order.returned ? 'คืนแล้ว' : 'คืนสินค้า'}</button>
                    <button class="btn btn-danger" style="padding:4px 14px;font-size:12px;" onclick="deleteOrder('${order.id}')"><i class="fas fa-trash"></i> ลบ</button>
                </div>
            </div>
        `;
    }).join('');
}

function toggleFullHistory() {
    showFullHistory = !showFullHistory;
    const container = document.getElementById('fullHistoryContainer');
    container.style.display = showFullHistory ? 'block' : 'none';
    if (showFullHistory) {
        renderFullHistory();
        document.querySelector('#page-dashboard .btn-secondary').innerHTML = '<i class="fas fa-chevron-up"></i> ซ่อนประวัติทั้งหมด';
    } else {
        document.querySelector('#page-dashboard .btn-secondary').innerHTML = '<i class="fas fa-history"></i> ดูประวัติทั้งหมด';
    }
}

// ================================================================
// ===== ORDER HISTORY FUNCTIONS (สำหรับ Full History) =====
// ================================================================

function editOrder(orderId) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) return;

    let itemHtml = order.items.map((item, index) => `
        <div class="flex gap-8" style="align-items:center;padding:8px 0;border-bottom:1px solid #e2e8f0;color:#0f172a;">
            <span style="flex:1;font-weight:600;">${item.name}</span>
            <button onclick="editOrderItemQty('${orderId}', ${index}, -1)" style="width:28px;height:28px;border-radius:50%;border:none;background:#e2e8f0;cursor:pointer;font-weight:bold;">-</button>
            <span id="qty-${orderId}-${index}" style="font-weight:700;min-width:30px;text-align:center;">${item.quantity}</span>
            <button onclick="editOrderItemQty('${orderId}', ${index}, 1)" style="width:28px;height:28px;border-radius:50%;border:none;background:#e2e8f0;cursor:pointer;font-weight:bold;">+</button>
            <span style="min-width:80px;text-align:right;font-weight:600;">${(item.price * item.quantity).toLocaleString()} บาท</span>
        </div>
    `).join('');

    const html = `
        <div style="max-height:400px;overflow-y:auto;">
            ${itemHtml}
        </div>
        <div style="margin-top:16px;padding-top:16px;border-top:2px solid #e2e8f0;color:#0f172a;">
            <div class="flex-between"><span>ยอดรวม:</span><span>${order.subtotal.toLocaleString()} บาท</span></div>
            <div class="flex-between"><span>เก็บค่าส่ง:</span><span>${order.shipping.toLocaleString()} บาท</span></div>
            ${order.discount > 0 ? `<div class="flex-between"><span>ส่วนลด:</span><span>-${order.discount.toLocaleString()} บาท</span></div>` : ''}
            <div class="flex-between" style="font-size:20px;font-weight:700;color:#1d4ed8;"><span>ยอดสุทธิ:</span><span id="editOrderTotal">${order.total.toLocaleString()} บาท</span></div>
        </div>
        <div style="margin-top:12px;border-top:1px solid #e2e8f0;padding-top:12px;">
            <div class="form-group"><label>เลขพัสดุ (Tracking Number)</label><input type="text" id="editTrackingNumber" value="${order.trackingNumber || ''}" /></div>
            <div class="form-group"><label>ค่าส่งจริง (บาท) <span style="font-weight:normal;color:#64748b;">(ใช้คำนวณกำไร/ขาดทุนค่าส่ง)</span></label>
                <input type="number" id="editActualShipping" value="${order.actualShipping !== undefined && order.actualShipping !== null ? order.actualShipping : ''}" step="0.01" min="0" />
                <span style="font-size:12px;color:#64748b;">เก็บจากลูกค้า ${order.shipping} บาท, กรอกค่าส่งที่จ่ายจริง</span>
            </div>
        </div>
        <button class="btn btn-success mt-12" id="saveOrderEditBtn"><i class="fas fa-save"></i> บันทึกการแก้ไข</button>
    `;

    showModal(`แก้ไขออเดอร์ ${order.id}`, html, () => {});
    window._editingOrderId = orderId;
    
    const actualShippingInput = document.getElementById('editActualShipping');
    if (actualShippingInput) {
        actualShippingInput.addEventListener('input', function() {
            // ไม่ต้องคำนวณยอดสุทธิใหม่ เพราะยอดสุทธิใช้ 50 เสมอ
            // แค่แสดงข้อมูล
        });
    }

    document.getElementById('saveOrderEditBtn').addEventListener('click', () => {
        saveOrderEdit(orderId);
    });
}

function saveOrderEdit(orderId) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) return;
    const trackingNumber = document.getElementById('editTrackingNumber').value.trim();
    const actualShippingInput = document.getElementById('editActualShipping');
    let actualShipping = parseFloat(actualShippingInput.value);
    if (isNaN(actualShipping) || actualShipping < 0) actualShipping = null;
    order.trackingNumber = trackingNumber || undefined;
    order.actualShipping = actualShipping;
    // ยอดสุทธิยังคงใช้ 50 บาทเสมอ
    order.total = order.subtotal + (order.shipping || 50) - order.discount;
    saveData();
    renderAll();
    closeModal();
    showToast(`อัปเดตออเดอร์ ${order.id} สำเร็จ`, 'success');
}

function editOrderItemQty(orderId, index, delta) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) return;
    const item = order.items[index];
    if (!item) return;
    const newQty = item.quantity + delta;
    if (newQty < 1) { showToast('จำนวนต้องมากกว่า 0', 'error'); return; }
    item.quantity = newQty;
    order.subtotal = order.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    order.total = order.subtotal + (order.shipping || 50) - order.discount;
    document.getElementById(`qty-${orderId}-${index}`).textContent = newQty;
    document.getElementById('editOrderTotal').textContent = order.total.toLocaleString();
}

function viewOrderBill(orderId) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) return;
    generateBill(order);
}

function deleteOrder(orderId) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) return;
    confirmAction('ยืนยันการลบ', `คุณแน่ใจหรือไม่ที่จะลบออเดอร์ "${order.id}"?`, () => {
        data.orders = data.orders.filter(o => o.id !== orderId);
        saveData();
        renderAll();
        showToast(`ลบออเดอร์ ${order.id} สำเร็จ`, 'success');
    });
}

function returnOrder(orderId) {
    const order = data.orders.find(o => o.id === orderId);
    if (!order) { showToast('ไม่พบออเดอร์', 'error'); return; }
    if (order.returned) { showToast('ออเดอร์นี้คืนสินค้าแล้ว', 'warning'); return; }
    confirmAction('ยืนยันการคืนสินค้า', `คุณแน่ใจหรือไม่ที่จะคืนสินค้าทั้งหมดในออเดอร์ ${order.id}?`, () => {
        order.returned = true;
        order.returnDate = new Date().toISOString();
        saveData();
        renderAll();
        showToast(`คืนสินค้าสำเร็จสำหรับออเดอร์ ${order.id}`, 'success');
    });
}

// ================================================================
// ===== BULK ADD =====
// ================================================================

function showBulkAddModal() {
    const html = `
        <div class="form-group">
            <label>ป้อนข้อมูลสินค้า (แต่ละบรรทัด: ชื่อ,ธาตุ,ประเภท,ระดับ,ราคา)</label>
            <textarea id="bulkInput" rows="10" placeholder="Pikachu,ไฟฟ้า,Basic,Common,500&#10;Charizard,ไฟ,Stage 2,Rare,2000"></textarea>
        </div>
        <div class="flex gap-8">
            <button class="btn btn-success" id="bulkAddConfirmBtn"><i class="fas fa-plus"></i> เพิ่มทั้งหมด</button>
            <button class="btn btn-secondary" onclick="closeModal()">ยกเลิก</button>
        </div>
    `;
    showModal('เพิ่มสินค้าแบบรวม', html, () => {});
    document.getElementById('bulkAddConfirmBtn').addEventListener('click', () => {
        const input = document.getElementById('bulkInput').value;
        bulkAddProducts(input);
        closeModal();
    });
}

function bulkAddProducts(text) {
    const lines = text.split('\n').filter(line => line.trim() !== '');
    if (lines.length === 0) { showToast('กรุณาป้อนข้อมูล', 'error'); return; }
    let added = 0, errors = 0;
    for (const line of lines) {
        const parts = line.split(',').map(s => s.trim());
        if (parts.length < 5) {
            errors++;
            continue;
        }
        const [name, element, type, level, priceStr] = parts;
        const price = parseFloat(priceStr);
        if (!name || !element || !type || !level || isNaN(price) || price < 0) {
            errors++;
            continue;
        }
        if (!data.elements.includes(element)) {
            data.elements.push(element);
        }
        if (!data.types.includes(type)) {
            data.types.push(type);
        }
        if (!data.levels.includes(level)) {
            data.levels.push(level);
        }
        const product = {
            id: generateId(),
            name,
            element,
            type,
            level,
            price,
            image: ''
        };
        data.products.push(product);
        added++;
    }
    saveData();
    renderAll();
    showToast(`เพิ่มสินค้าไป ${added} รายการ${errors > 0 ? `, มีข้อผิดพลาด ${errors} รายการ` : ''}`, 'success');
}

// ================================================================
// ===== AUTO BACKUP =====
// ================================================================

function startAutoBackup(intervalMinutes) {
    if (autoBackupTimer) clearInterval(autoBackupTimer);
    if (intervalMinutes <= 0) return;
    autoBackupTimer = setInterval(() => {
        saveData();
        showToast('สำรองข้อมูลอัตโนมัติสำเร็จ', 'info');
    }, intervalMinutes * 60 * 1000);
}

function stopAutoBackup() {
    if (autoBackupTimer) {
        clearInterval(autoBackupTimer);
        autoBackupTimer = null;
    }
}

function saveAutoBackupSettings() {
    const enabled = document.getElementById('autoBackupEnabled').checked;
    const interval = parseInt(document.getElementById('autoBackupInterval').value);
    data.settings.autoBackupEnabled = enabled;
    data.settings.autoBackupInterval = interval;
    saveData();
    if (enabled && interval > 0) {
        startAutoBackup(interval);
    } else {
        stopAutoBackup();
    }
    showToast('บันทึกการตั้งค่าสำรองข้อมูลอัตโนมัติสำเร็จ', 'success');
}

// ================================================================
// ===== SETTINGS FUNCTIONS =====
// ================================================================

function loadSettings() {
    const s = data.settings;
    document.getElementById('shopName').value = s.shopName || '';
    document.getElementById('primaryColor').value = s.primaryColor || '#FF85A2';
    document.getElementById('secondaryColor').value = s.secondaryColor || '#A78BFA';
    document.getElementById('billHeader').value = s.billHeader || '';
    document.getElementById('billFooter').value = s.billFooter || '';
    if (s.logo) {
        document.getElementById('logoPreview').src = s.logo;
        document.getElementById('logoPreview').style.display = 'block';
    }
    document.getElementById('autoBackupEnabled').checked = s.autoBackupEnabled || false;
    document.getElementById('autoBackupInterval').value = s.autoBackupInterval || 10;
    if (s.autoBackupEnabled && s.autoBackupInterval > 0) {
        startAutoBackup(s.autoBackupInterval);
    } else {
        stopAutoBackup();
    }
    updateSystemInfo();
}

function saveSettings() {
    data.settings.shopName = document.getElementById('shopName').value.trim();
    data.settings.primaryColor = document.getElementById('primaryColor').value;
    data.settings.secondaryColor = document.getElementById('secondaryColor').value;
    data.settings.billHeader = document.getElementById('billHeader').value.trim();
    data.settings.billFooter = document.getElementById('billFooter').value.trim();
    saveData();
    showToast('บันทึกการตั้งค่าสำเร็จ', 'success');
}

function updateSystemInfo() {
    const totalProducts = data.products.length;
    const totalOrders = data.orders.length;
    const lastBackup = data.lastBackup ? new Date(data.lastBackup).toLocaleString('th-TH') : 'ยังไม่มี';
    
    db.getStorageUsage().then(size => {
        const sizeDisplay = size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KB';
        document.getElementById('systemInfo').innerHTML = `
            <div class="stat-card"><div class="stat-value">${totalProducts}</div><div class="stat-label">สินค้าทั้งหมด</div></div>
            <div class="stat-card"><div class="stat-value">${totalOrders}</div><div class="stat-label">ออเดอร์ทั้งหมด</div></div>
            <div style="margin-top:12px;padding:12px;background:#f8fafc;border-radius:12px;font-size:13px;color:#334155;">
                <strong>พื้นที่ที่ใช้:</strong> ${sizeDisplay}
            </div>
            <div style="margin-top:8px;padding:12px;background:#f8fafc;border-radius:12px;font-size:13px;color:#334155;">
                <strong>Backup ล่าสุด:</strong> ${lastBackup}
            </div>
            <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn btn-primary" onclick="exportData()"><i class="fas fa-download"></i> Export JSON</button>
                <button class="btn btn-warning" onclick="document.getElementById('importFileInput').click()"><i class="fas fa-upload"></i> Import JSON</button>
                <button class="btn btn-danger" onclick="clearAllData()"><i class="fas fa-trash"></i> ล้างข้อมูลทั้งหมด</button>
            </div>
        `;
        document.getElementById('storageSize').textContent = sizeDisplay;
    }).catch(() => {
        document.getElementById('systemInfo').innerHTML = `<p style="color:#dc2626;">ไม่สามารถ读取ขนาดข้อมูล</p>`;
    });
}

// ================================================================
// ===== DROP ZONE =====
// ================================================================

function setupDropZone(zoneId, inputId, previewId) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    const preview = document.getElementById(previewId);

    if (!zone || !input || !preview) return;

    zone.addEventListener('click', () => input.click());

    zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('dragover');
    });

    zone.addEventListener('dragleave', () => {
        zone.classList.remove('dragover');
    });

    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleFile(files[0], preview);
        }
    });

    input.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFile(e.target.files[0], preview);
        }
    });
}

function handleFile(file, preview) {
    if (!file.type.startsWith('image/')) {
        showToast('กรุณาเลือกไฟล์รูปภาพเท่านั้น', 'error');
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        showToast('ไฟล์มีขนาดเกิน 5MB', 'error');
        return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
        preview.src = e.target.result;
        preview.style.display = 'block';
    };
    reader.readAsDataURL(file);
}

// ================================================================
// ===== POPULATE SELECTS =====
// ================================================================

function populateSelectOptions(selectId, options) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const currentValue = select.value;
    select.innerHTML = '<option value="">ทั้งหมด</option>' + options.map(opt => `<option value="${opt}">${opt}</option>`).join('');
    select.value = currentValue;
}

function populateAllSelects() {
    const selects = [
        'posElement', 'posType', 'posLevel',
        'inventoryElement', 'inventoryType', 'inventoryLevel',
        'addProductElement', 'addProductType', 'addProductLevel'
    ];
    selects.forEach(id => {
        if (id.includes('Element')) populateSelectOptions(id, data.elements);
        else if (id.includes('Type')) populateSelectOptions(id, data.types);
        else if (id.includes('Level')) populateSelectOptions(id, data.levels);
    });
}

// ================================================================
// ===== DATA EXPORT/IMPORT =====
// ================================================================

function exportData() {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pokemon_data_backup_${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    data.lastBackup = new Date().toISOString();
    saveData();
    showToast('ส่งออกข้อมูลสำเร็จ', 'success');
}

function importData(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const imported = JSON.parse(e.target.result);
            if (!imported.products || !Array.isArray(imported.products) ||
                !imported.orders || !Array.isArray(imported.orders) ||
                !imported.elements || !Array.isArray(imported.elements) ||
                !imported.types || !Array.isArray(imported.types) ||
                !imported.levels || !Array.isArray(imported.levels) ||
                !imported.settings || typeof imported.settings !== 'object') {
                showToast('ไฟล์ข้อมูลไม่ถูกต้อง: ขาดฟิลด์ที่จำเป็น', 'error');
                return;
            }
            confirmAction('นำเข้าข้อมูล', 'การนำเข้าข้อมูลจะลบข้อมูลเดิมทั้งหมด คุณแน่ใจหรือไม่?', () => {
                data = imported;
                data.lastBackup = new Date().toISOString();
                saveData();
                renderAll();
                showToast('นำเข้าข้อมูลสำเร็จ', 'success');
            });
        } catch (err) {
            showToast('เกิดข้อผิดพลาดในการนำเข้า: ' + err.message, 'error');
        }
    };
    reader.readAsText(file);
}

function clearAllData() {
    confirmAction('ล้างข้อมูลทั้งหมด', 'คุณแน่ใจหรือไม่ที่จะล้างข้อมูลทั้งหมด? การกระทำนี้ไม่สามารถย้อนกลับได้!', () => {
        data = JSON.parse(JSON.stringify(defaultData));
        saveData();
        renderAll();
        showToast('ล้างข้อมูลทั้งหมดสำเร็จ', 'success');
    });
}

// ================================================================
// ===== SAVE DATA =====
// ================================================================

async function saveData() {
    try {
        await db.saveFullData(data);
        saveToLocalStorageBackup(data);
        updateSystemInfo();
    } catch (err) {
        console.error('Error saving to IndexedDB:', err);
        showToast('เกิดข้อผิดพลาดในการบันทึกข้อมูล (ใช้ localStorage สำรอง)', 'error');
        saveToLocalStorageBackup(data);
    }
}

// ================================================================
// ===== NAVIGATION =====
// ================================================================

function navigateTo(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(`page-${page}`).classList.add('active');
    document.querySelectorAll('.nav-links button').forEach(b => b.classList.remove('active'));
    document.querySelector(`.nav-links button[data-page="${page}"]`).classList.add('active');
    
    if (page === 'pos') renderPOS();
    else if (page === 'inventory') renderInventory();
    else if (page === 'dashboard') renderDashboard();
    else if (page === 'settings') loadSettings();
}

// ================================================================
// ===== RENDER ALL =====
// ================================================================

function renderAll() {
    populateAllSelects();
    renderPOS();
    renderInventory();
    renderDashboard();
    loadSettings();
}

// ================================================================
// ===== INIT =====
// ================================================================

async function init() {
    try {
        await db.init();
        const hasData = await db.hasData();

        if (hasData) {
            const loaded = await db.loadAllData();
            data = {
                products: loaded.products || [],
                orders: loaded.orders || [],
                elements: loaded.elements || defaultData.elements,
                types: loaded.types || defaultData.types,
                levels: loaded.levels || defaultData.levels,
                settings: loaded.settings || defaultData.settings,
                lastBackup: loaded.lastBackup || null
            };
            showToast(`โหลดข้อมูลจาก IndexedDB สำเร็จ (${data.products.length} รายการ)`, 'success');
        } else {
            const backup = loadFromLocalStorageBackup();
            if (backup) {
                data = backup;
                await db.saveFullData(data);
                showToast('กู้คืนข้อมูลจาก LocalStorage สำเร็จ', 'success');
            } else {
                data = JSON.parse(JSON.stringify(defaultData));
                await db.saveFullData(data);
                showToast('เริ่มต้นข้อมูลใหม่', 'info');
            }
        }
    } catch (err) {
        console.warn('IndexedDB error, fallback to localStorage:', err);
        const backup = loadFromLocalStorageBackup();
        if (backup) {
            data = backup;
            showToast('โหลดข้อมูลจาก LocalStorage (IndexedDB ไม่ทำงาน)', 'warning');
        } else {
            data = JSON.parse(JSON.stringify(defaultData));
            saveToLocalStorageBackup(data);
            showToast('เริ่มต้นข้อมูลใหม่ (IndexedDB ไม่พร้อม)', 'warning');
        }
        try {
            await db.saveFullData(data);
        } catch (e) {}
    }

    document.getElementById('loadingOverlay').style.display = 'none';
    setupEventListeners();
    renderAll();
    navigateTo('pos');
    updateSystemInfo();
}

function setupEventListeners() {
    document.querySelectorAll('.nav-links button').forEach(btn => {
        btn.addEventListener('click', () => {
            navigateTo(btn.dataset.page);
        });
    });

    document.querySelectorAll('#posSearch, #posElement, #posType, #posLevel').forEach(el => {
        el.addEventListener('input', renderPOS);
        el.addEventListener('change', renderPOS);
    });

    document.querySelectorAll('#inventorySearch, #inventoryElement, #inventoryType, #inventoryLevel').forEach(el => {
        el.addEventListener('input', renderInventory);
        el.addEventListener('change', renderInventory);
    });

    document.getElementById('discountInput').addEventListener('input', renderCart);
    document.getElementById('cashReceived').addEventListener('input', renderCart);

    document.getElementById('addElementBtn').addEventListener('click', () => addFilter('element'));
    document.getElementById('addTypeBtn').addEventListener('click', () => addFilter('type'));
    document.getElementById('addLevelBtn').addEventListener('click', () => addFilter('level'));

    document.getElementById('addProductBtn').addEventListener('click', addProduct);
    document.getElementById('bulkAddBtn').addEventListener('click', showBulkAddModal);

    document.getElementById('confirmOrderBtn').addEventListener('click', confirmOrder);
    document.getElementById('generateBillBtn').addEventListener('click', () => generateBill());
    document.getElementById('clearCartBtn').addEventListener('click', () => {
        if (cart.length === 0) { showToast('ตะกร้าว่างแล้ว', 'info'); return; }
        confirmAction('เคลียร์ตะกร้า', 'คุณแน่ใจหรือไม่ที่จะล้างตะกร้าทั้งหมด?', () => {
            cart = [];
            renderCart();
            renderPOS();
            showToast('เคลียร์ตะกร้าเรียบร้อย', 'info');
        });
    });

    document.getElementById('saveSettingsBtn').addEventListener('click', saveSettings);
    document.getElementById('saveAutoBackupBtn').addEventListener('click', saveAutoBackupSettings);
    document.getElementById('previewBillBtn').addEventListener('click', () => {
        if (data.orders.length > 0) {
            generateBill(data.orders[0]);
        } else {
            const sampleOrder = {
                id: 'ORD-0001',
                date: new Date().toISOString(),
                customerName: 'ตัวอย่างลูกค้า',
                items: data.products.slice(0, 3).map(p => ({
                    productId: p.id,
                    name: p.name,
                    quantity: 2,
                    price: p.price,
                    image: p.image
                })),
                subtotal: data.products.slice(0, 3).reduce((sum, p) => sum + p.price * 2, 0),
                shipping: 50,
                discount: 0,
                total: data.products.slice(0, 3).reduce((sum, p) => sum + p.price * 2, 0) + 50,
                note: 'ตัวอย่างบิล'
            };
            generateBill(sampleOrder);
        }
    });

    document.getElementById('exportDataBtn').addEventListener('click', exportData);
    document.getElementById('importDataBtn').addEventListener('click', () => {
        document.getElementById('importFileInput').click();
    });
    document.getElementById('importFileInput').addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            importData(e.target.files[0]);
            e.target.value = '';
        }
    });

    setupDropZone('addDropZone', 'addImageInput', 'addImagePreview');
    setupDropZone('logoDropZone', 'logoInput', 'logoPreview');

    document.getElementById('logoDropZone').addEventListener('click', () => {
        document.getElementById('logoInput').click();
    });
    document.getElementById('logoInput').addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            const file = e.target.files[0];
            if (!file.type.startsWith('image/')) {
                showToast('กรุณาเลือกไฟล์รูปภาพ', 'error');
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                showToast('ไฟล์มีขนาดเกิน 5MB', 'error');
                return;
            }
            const reader = new FileReader();
            reader.onload = (ev) => {
                data.settings.logo = ev.target.result;
                document.getElementById('logoPreview').src = ev.target.result;
                document.getElementById('logoPreview').style.display = 'block';
                saveData();
                showToast('อัปโหลดโลโก้สำเร็จ', 'success');
            };
            reader.readAsDataURL(file);
        }
    });
}

document.addEventListener('DOMContentLoaded', init);