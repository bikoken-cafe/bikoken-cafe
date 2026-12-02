import { randomUUID } from 'crypto';

const MENU_INFO = {
  'm3': { name: 'ハンドドリップコーヒー', price: 210 },
  'm4': { name: 'カシスソーダ', price: 260 },
  'm1': { name: 'クランベリーサイダー', price: 260 },
  'm2': { name: 'カシス烏龍', price: 260 }
};

const FIREBASE_DB_URL = 'https://bikokenn-cafe-default-rtdb.firebaseio.com/bikoken';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { sourceId, cartItems } = req.body || {};

    if (!sourceId || !Array.isArray(cartItems) || cartItems.length === 0) {
      return res.status(400).json({ error: '注文データが不正です' });
    }

    let totalAmount = 0;
    const cleanItems = [];

    for (const item of cartItems) {
      const info = MENU_INFO[item.id];
      const qty = Number(item.q);
      if (!info || !Number.isInteger(qty) || qty <= 0 || qty > 20) {
        return res.status(400).json({ error: '商品または数量が不正です' });
      }
      totalAmount += info.price * qty;
      cleanItems.push({
        id: item.id,
        nm: info.name,
        pr: info.price,
        q: qty,
        sp: item.sp ? String(item.sp).slice(0, 50) : ''
      });
    }

    const rawToken = (process.env.SQUARE_ACCESS_TOKEN || '').trim();
    const rawLoc = (process.env.SQUARE_LOCATION_ID || '').trim();
    const accessToken = rawLoc.startsWith('EAAA') ? rawLoc : rawToken;
    const locationId = 'LRYBX5AH6PHXB';

    if (!accessToken) {
      return res.status(500).json({ error: 'Squareアクセストークンが未設定です' });
    }

    const response = await fetch('https://connect.squareup.com/v2/payments', {
      method: 'POST',
      headers: {
        'Square-Version': '2024-01-18',
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        source_id: sourceId,
        idempotency_key: randomUUID(),
        amount_money: {
          amount: totalAmount,
          currency: 'JPY'
        },
        location_id: locationId
      })
    });

    const data = await response.json();

    if (!response.ok) {
      const errObj = data?.errors?.[0];
      const msg = errObj ? `Square拒否(${errObj.code}): ${errObj.detail || ''}` : '決済が承認されませんでした';
      return res.status(response.status).json({ error: msg });
    }

    const orderId = 'BIKO-' + Math.floor(1000 + Math.random() * 9000);
    const now = new Date(Date.now() + 9 * 3600 * 1000);
    const tm = String(now.getUTCHours()).padStart(2, '0') + ':' + String(now.getUTCMinutes()).padStart(2, '0');

    const oData = {
      id: orderId,
      md: '事前決済',
      tm: tm,
      it: cleanItems,
      st: 'new',
      ts: Date.now()
    };

    try {
      await fetch(`${FIREBASE_DB_URL}/ord/${orderId}.json`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(oData)
      });
    } catch (fbErr) {
      console.error('Firebase Backup Write Error:', fbErr);
    }

    return res.status(200).json({
      success: true,
      paymentId: data.payment?.id || 'paid',
      orderId: orderId
    });

  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'サーバー通信エラーが発生しました' });
  }
}
