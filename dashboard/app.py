"""Lumière Table dashboard.  Started automatically by `node server.js`, or manually:
   streamlit run dashboard/app.py"""
import base64, hashlib, hmac, html, json, os
from pathlib import Path
import pandas as pd
import streamlit as st
import analysis as A
import charts as C

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'
SAGE, ROSE, SAND = '#737A6B', '#C69A92', '#C3B499'

st.set_page_config(page_title='Lumière Table · Dashboard', page_icon='✦', layout='wide')
st.markdown("""<style>
@import url('https://fonts.googleapis.com/css2?family=Herr+Von+Muellerhoff&family=Cormorant+Garamond:wght@400;600&display=swap');
html, body, [class*="css"] {font-family:'Cormorant Garamond',serif;}
.title {font-family:'Herr Von Muellerhoff',cursive;font-size:4.6rem;color:#737A6B;text-align:center;line-height:1;margin:0}
.sub {text-align:center;color:#8a8a80;margin-bottom:1.5rem}
.insight {background:#fff;border:1px solid #D8D5CF;border-radius:14px;padding:1rem 1.3rem;font-size:1.15rem;margin-bottom:.8rem}
[data-testid="stMetricValue"] {color:#C69A92}
</style>""", unsafe_allow_html=True)


# ---------- admin login (same key as the admin page) ----------
def key_record():
    """The signed hash of the admin key (data/admin-key.jws), or None if missing or altered."""
    try:
        head, body, sig = (DATA / 'admin-key.jws').read_text().strip().split('.')
        secret = os.environ.get('JWS_SECRET') or (DATA / 'jws-secret.key').read_text().strip()
        good = base64.urlsafe_b64encode(hmac.new(secret.encode(), f'{head}.{body}'.encode(), hashlib.sha256).digest()).rstrip(b'=')
        if not hmac.compare_digest(good, sig.encode()):
            return None
        return json.loads(base64.urlsafe_b64decode(body + '=' * (-len(body) % 4)))
    except Exception:
        return None


def key_ok(typed, rec):
    env = os.environ.get('ADMIN_KEY')
    if env:
        return hmac.compare_digest(typed.encode(), env.encode())
    if len(typed) != rec['n']:
        return False
    h = hashlib.scrypt(typed.encode(), salt=rec['salt'].encode(), n=16384, r=8, p=1, dklen=32)
    return hmac.compare_digest(h.hex(), rec['hash'])


def logged_in():
    tok = os.environ.get('LUMIERE_PROXY_TOKEN', '')     # set by server.js, which only forwards visitors who typed the admin key
    if tok:
        try:
            sent = st.context.headers.get('X-Lumiere-Proxy', '')
        except Exception:
            sent = ''
        if sent and hmac.compare_digest(sent.encode(), tok.encode()):
            return True                                   # came through the website; opening this port directly falls through to the key box below
    if st.session_state.get('ok'):
        return True
    key = os.environ.get('ADMIN_KEY') or key_record()
    st.markdown('<p class="title">Lumière Table</p><p class="sub">Admin dashboard</p>', unsafe_allow_html=True)
    if not key:
        st.error('No admin key found yet. Start the website with `node server.js` once, then reload.')
        return False
    _, mid, _ = st.columns([1, 1, 1])
    with mid:
        typed = st.text_input('Admin key', type='password')
        if typed and key_ok(typed, key):
            st.session_state['ok'] = True
            st.rerun()
        elif typed:
            st.error('Wrong key.')
    return False


if not logged_in():
    st.stop()


def safe_csv(d):
    """Stops Excel from running a customer's text as a formula (e.g. =HYPERLINK(...)) when the CSV is opened."""
    d = d.copy()
    for c in d.select_dtypes(include=['object', 'string']).columns:
        d[c] = d[c].map(lambda v: "'" + v if isinstance(v, str) and v[:1] in ('=', '+', '-', '@', '\t', '\r') else v)
    return d.to_csv(index=False).encode('utf-8-sig')


@st.cache_data(ttl=5)
def get_data():
    return A.load_orders(DATA), A.load_prices(DATA)


with st.spinner('Steeping your numbers… one moment ✦'):
    df_all, prices = get_data()
C.ARCHIVED = A.archived_names(DATA)
st.markdown('<p class="title">Dashboard</p><p class="sub">Which products sell best, who is ordering, and where every lead stands</p>', unsafe_allow_html=True)

if df_all.empty:
    st.info('No requests yet. When someone submits the contact form, the numbers will appear here.')
    if st.button('Refresh data'):
        st.cache_data.clear()
        st.rerun()
    st.stop()

# ---------- sidebar filters: everything on the page reacts to these ----------
with st.sidebar:
    st.markdown('### Filters')
    if st.button('Refresh data'):
        st.cache_data.clear()
        st.rerun()
    events = st.multiselect('Event', sorted(df_all['Event'].dropna().unique()))
    products = st.multiselect('Products', sorted(A.items_table(df_all)['Product'].unique()))
    statuses = st.multiselect('Status', A.ALL_STATUS)
    ages = df_all['Age'].dropna()
    age = None
    if len(ages) and ages.min() < ages.max():
        age = st.slider('Age', int(ages.min()), int(ages.max()), (int(ages.min()), int(ages.max())))
    received = None
    rec = df_all['Received'].dropna()
    if len(rec):
        picked = st.date_input('Received between', (rec.min().date(), rec.max().date()))
        if isinstance(picked, tuple) and len(picked) == 2:
            received = picked
    st.caption('Leave a filter empty to include everything.')

df = A.apply_filters(df_all, events, age, statuses, received, products)
items = A.items_table(df)
if products:
    items = items[items['Product'].isin(products)]
if df.empty:
    st.warning('No leads match these filters.')
    st.stop()
s = A.summary(df, items)

tab_over, tab_prod, tab_cust, tab_pipe, tab_leads = st.tabs(['Overview', 'Products', 'Customers', 'Pipeline', 'Leads'])

# ================= OVERVIEW =================
with tab_over:
    c1, c2, c3, c4, c5 = st.columns(5)
    c1.metric('Leads', s['leads'])
    c2.metric('Items requested', s['items'])
    c3.metric('Conversion', f"{A.conversion(df)}%", help='Share of leads marked Confirmed or Delivered')
    c4.metric('Average age', s['avg_age'] if s['avg_age'] is not None else '-')
    c5.metric('Upcoming events', s['upcoming'])
    if s['top_product']:
        st.markdown(f"<div class='insight'>✦ <b>{html.escape(s['top_product'])}</b> is bringing the most sales: requested "
                    f"<b>{s['top_product_n']}</b> times ({s['top_product_share']}% of all items).</div>", unsafe_allow_html=True)
    if s['top_age_group']:
        st.markdown(f"<div class='insight'>✦ The majority of customers are aged <b>{s['top_age_group']}</b> "
                    f"({s['top_age_group_n']} of {s['leads']} leads, {s['top_age_group_share']}%). Median age: {s['median_age']:.0f}.</div>", unsafe_allow_html=True)
    left, right = st.columns([3, 2])
    left.plotly_chart(C.trend(df), key='trend')
    right.plotly_chart(C.donut(A.event_counts(df), 'Events'), key='events')
    st.subheader('Next events')
    nxt = df[df['Event date'] >= pd.Timestamp.today().normalize()].sort_values('Event date')
    if len(nxt):
        st.dataframe(nxt[['Event date', 'Event', 'Name', 'What they purchased', 'Status']].head(8), hide_index=True)
    else:
        st.caption('No upcoming events.')

# ================= PRODUCTS =================
with tab_prod:
    stk = A.load_stock(DATA)
    if len(stk):
        st.subheader('Inventory')
        alert = stk[~stk['State'].isin(['In stock', 'Archived'])]
        if len(alert):
            st.warning('  ·  '.join(f"{r.Product}: {'OUT OF STOCK' if r.State == 'Out of stock' else str(r.Stock) + ' left'}" for r in alert.itertuples()))
        st.plotly_chart(C.stock_bar(stk), key='stock')
        st.caption('Edit stock on the Products page of the admin area.')
    view = st.radio('Rank products by', ['Number of requests', 'Estimated value'], horizontal=True)
    if view == 'Number of requests':
        st.plotly_chart(C.ranked_bar(A.product_counts(items), 'Most requested products'), key='pbar')
    else:
        val = A.product_value(items, prices)
        st.plotly_chart(C.ranked_bar(val, 'Estimated value (starting price x times requested)', money=True), key='pval')
        st.caption('A rough guide only: real totals depend on quantity and number of days, which the form does not record.')
    left, right = st.columns(2)
    left.plotly_chart(C.heat(A.product_by_event(items), 'Product x event type'), key='pe')
    right.plotly_chart(C.heat(A.product_by_age(items), 'Product x age group'), key='pa')
    st.plotly_chart(C.treemap(items), key='tree')
    st.subheader('Frequently requested together')
    pr = A.pairs(items)
    if len(pr):
        st.dataframe(pr, hide_index=True)
    else:
        st.caption('No lead has asked for more than one product yet.')

# ================= CUSTOMERS =================
with tab_cust:
    bins = st.slider('Bars in the age histogram', 4, 30, 10)
    left, right = st.columns(2)
    left.plotly_chart(C.age_hist(df, bins), key='ah')
    right.plotly_chart(C.age_box(df), key='ab')
    left, right = st.columns(2)
    left.plotly_chart(C.donut(A.age_group_counts(df).loc[lambda x: x > 0], 'Age groups'), key='ag')
    days = A.lead_time_days(df)
    if len(days):
        right.plotly_chart(C.lead_time(days), key='lt')
        right.caption(f'Median booking lead time: {days.median():.0f} days')
    st.subheader('Repeat customers')
    rc = A.repeat_customers(df)
    if len(rc):
        st.dataframe(rc, hide_index=True)
    else:
        st.caption('No customer has submitted more than once yet.')

# ================= PIPELINE =================
with tab_pipe:
    f = A.funnel(df)
    left, right = st.columns([3, 2])
    left.plotly_chart(C.funnel(f), key='fun')
    right.metric('Conversion (Confirmed + Delivered)', f"{A.conversion(df)}%")
    right.metric('Lost', int((df['Status'] == 'Lost').sum()))
    counts = df['Status'].value_counts().reindex(A.ALL_STATUS).fillna(0).astype(int).rename('Leads')
    right.dataframe(counts)
    st.caption('Change a lead\'s status and add notes on the Leads page of the admin area, then press Refresh data.')

# ================= LEADS =================
with tab_leads:
    q = st.text_input('Search name, email, event or product', placeholder='Type to filter…')
    view_df = df[A.COLS].sort_values('Received', ascending=False)
    if q:
        blob = view_df[['Name', 'Email', 'Event', 'What they purchased']].astype('string').fillna('').agg(' '.join, axis=1)
        view_df = view_df[blob.str.contains(q, case=False, regex=False)]
    st.caption(f'{len(view_df)} leads')
    st.dataframe(view_df, hide_index=True)
    st.download_button('Download as CSV', safe_csv(view_df), 'lumiere-leads.csv', 'text/csv')
