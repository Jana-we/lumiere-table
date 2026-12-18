"""Data helpers for the dashboard (plain pandas, no Streamlit - easy to test)."""
import json, re, sqlite3
from collections import Counter
from itertools import combinations
from pathlib import Path
import pandas as pd

COLS = ['What they purchased', 'Event', 'Email', 'Name', 'Age', 'Event date', 'Notes', 'Received', 'Status', 'Internal note']
STAGES = ['New', 'Contacted', 'Quoted', 'Confirmed', 'Delivered']   # pipeline order; 'Lost' is a separate outcome
ALL_STATUS = STAGES + ['Lost']
AGE_BINS = [0, 17, 24, 34, 44, 54, 200]
AGE_LABELS = ['0-17', '18-24', '25-34', '35-44', '45-54', '55+']


def _query(data_dir, sql):
    """Read-only query on the website's SQLite database (data/lumiere.db). Returns None if there is no database."""
    db = Path(data_dir) / 'lumiere.db'
    if not db.exists():
        return None
    try:
        con = sqlite3.connect(db.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
        try:
            return con.execute(sql).fetchall()
        finally:
            con.close()
    except Exception:
        return None


def load_orders(data_dir):
    """Reads the leads from the database. Falls back to orders.xlsx / quotes.json for older setups."""
    data_dir = Path(data_dir)
    df = None
    rows = _query(data_dir, 'SELECT items,type,email,name,age,event_date,message,received,status,internal_note FROM quotes ORDER BY id')
    if rows is not None:
        df = pd.DataFrame([{
            'What they purchased': ', '.join(json.loads(r[0] or '[]')), 'Event': r[1], 'Email': r[2], 'Name': r[3], 'Age': r[4], 'Event date': r[5],
            'Notes': r[6], 'Received': (r[7] or '')[:16].replace('T', ' '), 'Status': r[8], 'Internal note': r[9]} for r in rows], columns=COLS)
    xlsx = data_dir / 'orders.xlsx'
    if df is None and xlsx.exists():
        try:
            df = pd.read_excel(xlsx, engine='openpyxl')
        except Exception:
            df = None
    if df is None:
        q = data_dir / 'quotes.json'
        rows = json.loads(q.read_text('utf-8')) if q.exists() else []
        df = pd.DataFrame([{
            'What they purchased': ', '.join(r.get('items', [])), 'Event': r.get('type'), 'Email': r.get('email'),
            'Name': r.get('name'), 'Age': r.get('age'), 'Event date': r.get('date'), 'Notes': r.get('message'),
            'Received': (r.get('received') or '')[:16].replace('T', ' '),
            'Status': r.get('status', 'New'), 'Internal note': r.get('internalNote', ''),
        } for r in rows], columns=COLS)
    for c in COLS:
        if c not in df.columns:
            df[c] = None
    df = df[COLS].copy()
    df['Age'] = pd.to_numeric(df['Age'], errors='coerce')
    df['Received'] = pd.to_datetime(df['Received'], errors='coerce')
    df['Event date'] = pd.to_datetime(df['Event date'], errors='coerce')
    df['Age group'] = pd.cut(df['Age'], bins=AGE_BINS, labels=AGE_LABELS)
    st = df['Status'].astype('string').fillna('')
    df['Status'] = st.where(st.str.strip() != '', 'New')
    df['Lead'] = range(len(df))
    return df


def load_prices(data_dir):
    """Product -> starting price per day, read from data/products.json ('from $2 / day')."""
    rows = _query(data_dir, 'SELECT name, price FROM products ORDER BY position')
    if rows is not None:
        old = _query(data_dir, 'SELECT name, price FROM archived_products ORDER BY archived_at') or []
        return {n: float(pr) for n, pr in old + rows}        # active prices win
    try:
        prods = json.loads((Path(data_dir) / 'products.json').read_text('utf-8'))
    except Exception:
        return {}
    out = {}
    for p in prods:
        price = p.get('price')
        if isinstance(price, (int, float)):
            out[p['name']] = float(price)
        else:
            m = re.search(r'\$\s*(\d+(?:\.\d+)?)', str(price or ''))
            if m:
                out[p['name']] = float(m.group(1))
    return out


def load_stock(data_dir):
    """Stock levels from data/products.json."""
    cols = ['Product', 'Stock', 'Alert at', 'State']
    q = _query(data_dir, 'SELECT name, stock, threshold FROM products ORDER BY position')
    if q is not None:
        prods = [{'name': n, 'stock': s, 'threshold': t} for n, s, t in q]
    else:
        try:
            prods = json.loads((Path(data_dir) / 'products.json').read_text('utf-8'))
        except Exception:
            return pd.DataFrame(columns=cols)
    rows = []
    for p in prods:
        stock, th = int(p.get('stock', 0)), int(p.get('threshold', 0))
        rows.append({'Product': p['name'], 'Stock': stock, 'Alert at': th,
                     'State': 'Out of stock' if stock <= 0 else ('Running low' if stock <= th else 'In stock')})
    active = {r['Product'] for r in rows}
    for n, s, t in _query(data_dir, 'SELECT name, stock, threshold FROM archived_products') or []:
        if n not in active:
            rows.append({'Product': n, 'Stock': s, 'Alert at': t, 'State': 'Archived'})
    return pd.DataFrame(rows, columns=cols)


def archived_names(data_dir):
    old = {r[0] for r in _query(data_dir, 'SELECT name FROM archived_products') or []}
    return old - {r[0] for r in _query(data_dir, 'SELECT name FROM products') or []}


def items_table(df):
    """One row per (lead, product) - splits the 'What they purchased' column."""
    parts = df['What they purchased'].astype('string').fillna('').str.split(',')
    t = df.assign(Product=parts).explode('Product')
    t['Product'] = t['Product'].astype('string').str.strip()
    return t[t['Product'].notna() & (t['Product'] != '')].reset_index(drop=True)


def product_counts(items):
    return items['Product'].value_counts()


def product_value(items, prices):
    """Estimated value = starting price x times requested (1 unit, 1 day - a rough guide, not real revenue)."""
    c = product_counts(items)
    v = c * pd.Series(prices, dtype='float64').reindex(c.index)
    return v.dropna().sort_values(ascending=False)


def age_group_counts(df):
    return df['Age group'].value_counts().reindex(AGE_LABELS).fillna(0).astype(int)


def age_by_product(items):
    ct = pd.crosstab(items['Age group'], items['Product'])
    return ct.reindex(AGE_LABELS).fillna(0).astype(int)


def event_counts(df):
    return df['Event'].value_counts()


def leads_per_day(df):
    d = df.dropna(subset=['Received'])
    return d.groupby(d['Received'].dt.strftime('%Y-%m-%d')).size()


def summary(df, items):
    s = {'leads': len(df), 'items': len(items)}
    pc = product_counts(items)
    s['top_product'] = pc.index[0] if len(pc) else None
    s['top_product_n'] = int(pc.iloc[0]) if len(pc) else 0
    s['top_product_share'] = round(100 * pc.iloc[0] / pc.sum()) if len(pc) else 0
    ages = df['Age'].dropna()
    s['avg_age'] = round(float(ages.mean()), 1) if len(ages) else None
    s['median_age'] = float(ages.median()) if len(ages) else None
    ag = age_group_counts(df)
    s['top_age_group'] = ag.idxmax() if ag.sum() else None
    s['top_age_group_n'] = int(ag.max()) if ag.sum() else 0
    s['top_age_group_share'] = round(100 * ag.max() / ag.sum()) if ag.sum() else 0
    s['upcoming'] = int((df['Event date'] >= pd.Timestamp.today().normalize()).sum())
    return s


# ---------- filters ----------
def apply_filters(df, events=None, age=None, statuses=None, received=None, products=None):
    m = pd.Series(True, index=df.index)
    if events:
        m &= df['Event'].isin(events)
    if age:
        m &= df['Age'].isna() | df['Age'].between(age[0], age[1])
    if statuses:
        m &= df['Status'].isin(statuses)
    if received and received[0] is not None and received[1] is not None:
        m &= (df['Received'] >= pd.Timestamp(received[0])) & (df['Received'] < pd.Timestamp(received[1]) + pd.Timedelta(days=1))
    if products:
        has = df['What they purchased'].astype('string').fillna('').apply(lambda x: any(p.strip() in products for p in x.split(',')))
        m &= has.astype(bool)
    return df[m].copy()


# ---------- deeper analysis ----------
def funnel(df):
    """How many leads reached each stage (a Delivered lead also counts as Contacted, Quoted, Confirmed)."""
    rank = df['Status'].map({s: i for i, s in enumerate(STAGES)})      # 'Lost' -> NaN
    return {s: (len(df) if i == 0 else int((rank >= i).sum())) for i, s in enumerate(STAGES)}


def conversion(df):
    return round(100 * df['Status'].isin(['Confirmed', 'Delivered']).sum() / len(df), 1) if len(df) else 0.0


def lead_time_days(df):
    """Days between the request and the event date."""
    return (df['Event date'] - df['Received'].dt.normalize()).dt.days.dropna()


def repeat_customers(df):
    g = df.assign(_e=df['Email'].astype('string').str.lower()).groupby('_e').agg(
        Name=('Name', 'first'), Leads=('Lead', 'size'), Last=('Received', 'max')).reset_index()
    return g[g['Leads'] > 1].sort_values('Leads', ascending=False).rename(columns={'_e': 'Email'})


def pairs(items):
    """Products that are requested together in the same lead."""
    c = Counter()
    for _, g in items.groupby('Lead'):
        for a, b in combinations(sorted(set(g['Product'])), 2):
            c[f'{a}  +  {b}'] += 1
    out = pd.DataFrame(c.most_common(), columns=['Products requested together', 'Times'])
    return out


def product_by_event(items):
    return pd.crosstab(items['Product'], items['Event'])


def product_by_age(items):
    return pd.crosstab(items['Product'], items['Age group']).reindex(columns=AGE_LABELS, fill_value=0)
