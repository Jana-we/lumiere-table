"""Interactive Plotly charts in the Lumière palette (hover, zoom, click legend to hide)."""
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go

ROSE, SAGE, SAND, MIST = '#C69A92', '#737A6B', '#C3B499', '#D8D5CF'
SEQ = [ROSE, SAGE, SAND, '#9C6F68', '#A9B09C', '#E3D6BF', '#8B7F6A']
SCALE = [[0, '#FAF6EE'], [1, ROSE]]


def style(fig, height=380, title=None):
    fig.update_layout(
        template='plotly_white', height=height, margin=dict(l=10, r=10, t=55 if title else 20, b=10),
        paper_bgcolor='rgba(0,0,0,0)', plot_bgcolor='rgba(0,0,0,0)', colorway=SEQ,
        font=dict(family='Cormorant Garamond, Georgia, serif', size=15, color='#4A4A40'),
        title=dict(text=title, x=0.01, font=dict(size=20, color=SAGE)) if title else None,
        hoverlabel=dict(bgcolor='white', font_size=14), legend=dict(orientation='h', y=-0.18, title=None))
    return fig


def trend(df):
    d = df.dropna(subset=['Received'])
    s = d.groupby(d['Received'].dt.strftime('%Y-%m-%d')).size()
    fig = go.Figure()
    fig.add_bar(x=s.index, y=s.values, name='New leads', marker_color=ROSE, hovertemplate='%{x}: %{y} leads<extra></extra>')
    fig.add_scatter(x=s.index, y=s.cumsum().values, name='Total so far', yaxis='y2', mode='lines+markers', line=dict(color=SAGE, width=3))
    fig.update_layout(yaxis=dict(title='Per day'), yaxis2=dict(title='Total', overlaying='y', side='right', showgrid=False))
    return style(fig, 360, 'Leads over time')


GREY = '#B0B0B0'
ARCHIVED = set()      # product names drawn in grey; filled by app.py


def grey_rows(fig, names):
    for i, n in enumerate(names):
        if n in ARCHIVED:
            fig.add_hrect(y0=i - .5, y1=i + .5, fillcolor=GREY, opacity=.55, line_width=0)


def ranked_bar(series, title, money=False):
    s = series.sort_values()
    fig = px.bar(x=list(s.values), y=list(s.index), orientation='h', text=s.values, color_discrete_sequence=[ROSE])
    fig.update_traces(marker_color=[GREY if n in ARCHIVED else ROSE for n in s.index])
    fig.update_traces(texttemplate='$%{text:,.0f}' if money else '%{text}', textposition='outside', cliponaxis=False)
    fig.update_xaxes(title=None)
    fig.update_yaxes(title=None)
    return style(fig, max(300, 70 + 48 * len(s)), title)


def donut(series, title):
    fig = px.pie(names=series.index, values=series.values, hole=0.55, color_discrete_sequence=SEQ)
    fig.update_traces(textinfo='label+percent', hovertemplate='%{label}: %{value}<extra></extra>')
    fig.update_layout(showlegend=False)
    return style(fig, 340, title)


def heat(ct, title):
    fig = px.imshow(ct, text_auto=True, aspect='auto', color_continuous_scale=SCALE, labels=dict(x='', y='', color='Requests'))
    fig.update_coloraxes(showscale=False)
    grey_rows(fig, ct.index)
    return style(fig, max(320, 90 + 50 * len(ct)), title)


def stacked(ct, title):
    fig = px.bar(ct, barmode='stack', color_discrete_sequence=SEQ, labels={'value': 'Requests', 'variable': ''})
    fig.update_xaxes(title=None)
    return style(fig, 380, title)


def age_hist(df, bins):
    fig = px.histogram(df.dropna(subset=['Age']), x='Age', nbins=bins, marginal='box', color_discrete_sequence=[SAGE], labels={'Age': 'Age'})
    fig.update_layout(bargap=0.06, yaxis_title='Customers')
    return style(fig, 400, 'Age distribution')


def age_box(df):
    fig = px.box(df.dropna(subset=['Age']), x='Event', y='Age', color='Event', points='all', color_discrete_sequence=SEQ)
    fig.update_layout(showlegend=False)
    fig.update_xaxes(title=None)
    return style(fig, 400, 'Age by event type')


def lead_time(days):
    fig = px.histogram(x=days, nbins=20, color_discrete_sequence=[SAND], labels={'x': 'Days between request and event'})
    fig.update_layout(yaxis_title='Leads', bargap=0.06)
    return style(fig, 340, 'How far ahead people book')


def funnel(counts):
    fig = go.Figure(go.Funnel(y=list(counts.keys()), x=list(counts.values()), textinfo='value+percent initial',
                              marker=dict(color=[ROSE, '#B88A82', SAND, SAGE, '#5E6455'])))
    return style(fig, 380, 'Pipeline funnel')


def treemap(items):
    d = items.assign(n=1)
    fig = px.treemap(d, path=[px.Constant('All requests'), 'Event', 'Product'], values='n', color_discrete_sequence=SEQ)
    t = fig.data[0]
    base = [SEQ[i % len(SEQ)] for i in range(len(t.labels))]
    t.marker.colors = [GREY if label in ARCHIVED else c for label, c in zip(t.labels, base)]
    fig.update_traces(textinfo='label+value', hovertemplate='%{label}: %{value}<extra></extra>')
    return style(fig, 420, 'Which products each event type asks for')


def stock_bar(stk):
    d = stk.sort_values('Stock')
    fig = px.bar(d, x='Stock', y='Product', orientation='h', color='State', text='Stock',
                 color_discrete_map={'In stock': SAGE, 'Running low': ROSE, 'Out of stock': '#5f5f5f', 'Archived': GREY})
    fig.update_traces(textposition='outside', cliponaxis=False)
    fig.update_yaxes(title=None)
    return style(fig, max(300, 70 + 48 * len(d)), 'Stock left per product')
