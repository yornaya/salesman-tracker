import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { orderAPI } from '../services/api';

const statusConfig = {
  pending: { bg: '#fef3c7', text: '#92400e', icon: '⏳' },
  confirmed: { bg: '#dbeafe', text: '#1e40af', icon: '✅' },
  shipped: { bg: '#e0e7ff', text: '#3730a3', icon: '📦' },
  delivered: { bg: '#dcfce7', text: '#166534', icon: '🎉' },
  cancelled: { bg: '#fee2e2', text: '#991b1b', icon: '✕' },
};

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function getStatusIcon(status) {
  const icons = {
    pending: '⏳',
    confirmed: '✅',
    shipped: '📦',
    delivered: '🎉',
    cancelled: '✕',
  };
  return icons[status] || '📋';
}

function formatDateTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function MyOrdersScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const searchDebounce = useRef(null);

  // Detail modal state
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [orderDetail, setOrderDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRefreshing, setDetailRefreshing] = useState(false);

  const fetchOrders = useCallback(async (searchTerm) => {
    try {
      const params = {};
      if (searchTerm) params.search = searchTerm;
      const res = await orderAPI.myOrders(params);
      setOrders(res.data.orders || []);
    } catch (err) {
      console.warn('Failed to load orders:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchOrders(search);
  };

  const handleSearchChange = (value) => {
    setSearch(value);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    searchDebounce.current = setTimeout(() => {
      fetchOrders(value);
    }, 300);
  };

  const openOrderDetail = async (order) => {
    setSelectedOrder(order);
    setDetailLoading(true);
    try {
      const res = await orderAPI.getById(order.order_id);
      setOrderDetail(res.data.order || order);
    } catch {
      // Fall back to list data if API fails
      setOrderDetail(order);
    } finally {
      setDetailLoading(false);
    }
  };

  const calcTotal = (items) =>
    (items || []).reduce(
      (sum, i) => sum + (parseFloat(i.unit_price) || 0) * (i.quantity || 0),
      0
    );

  const renderOrder = ({ item }) => {
    const cfg = statusConfig[item.status] || statusConfig.pending;
    const itemCount = (item.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
    const total = calcTotal(item.items);

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => openOrderDetail(item)}
      >
        <View style={[styles.card, { backgroundColor: colors.bgCard }]}>
          {/* Header row: client + status */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.clientName, { color: colors.text }]} numberOfLines={1}>
                {item.client_name}
              </Text>
              {item.client_contact ? (
                <Text style={[styles.contact, { color: colors.textMuted }]}>
                  📞 {item.client_contact}
                </Text>
              ) : null}
            </View>
            <View style={[styles.statusBadge, { backgroundColor: cfg.bg }]}>
              <Text style={[styles.statusText, { color: cfg.text }]}>
                {cfg.icon} {item.status.toUpperCase()}
              </Text>
            </View>
          </View>

          {/* Items preview */}
          <View style={styles.itemsPreview}>
            {(item.items || []).slice(0, 2).map((oi, idx) => (
              <Text key={idx} style={[styles.itemLine, { color: colors.textSecondary }]} numberOfLines={1}>
                • {oi.item_name || 'Item'} × {oi.quantity}
              </Text>
            ))}
            {(item.items || []).length > 2 && (
              <Text style={[styles.moreItems, { color: colors.textLight }]}>
                +{item.items.length - 2} more item{(item.items.length - 2) !== 1 ? 's' : ''}
              </Text>
            )}
          </View>

          {/* Remarks preview — one line; the full note is in the detail modal. */}
          {item.remarks ? (
            <Text
              style={[styles.remarksPreview, { color: colors.textMuted, borderLeftColor: colors.border }]}
              numberOfLines={1}
            >
              {item.remarks}
            </Text>
          ) : null}

          {/* Footer: date + updated at + totals */}
          <View style={[styles.footer, { borderTopColor: colors.borderLight }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.date, { color: colors.textMuted }]}>
                {new Date(item.created_at).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </Text>
              {item.updated_at ? (
                <Text style={[styles.updatedAt, { color: colors.textLight }]}>
                  Updated {new Date(item.updated_at).toLocaleDateString('en-IN', {
                    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                  })}
                </Text>
              ) : null}
            </View>
            <View style={styles.totals}>
              <Text style={[styles.itemCount, { color: colors.textLight }]}>
                {itemCount} item{itemCount !== 1 ? 's' : ''}
              </Text>
              <Text style={[styles.total, { color: colors.primary }]}>
                ₹{total.toFixed(2)}
              </Text>
            </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.bg, paddingTop: insets.top + 12 }]}>
      <Text style={[styles.heading, { color: colors.text }]}>My Orders</Text>

      {/* Search */}
      <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
        Search by Order ID or Client
      </Text>
      <View style={styles.searchContainer}>
        <TextInput
          style={[styles.searchInput, { backgroundColor: colors.bgCard, borderColor: colors.border, color: colors.text }]}
          accessibilityLabel="Search by Order ID or Client"
          value={search}
          onChangeText={handleSearchChange}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>

      <FlatList
        data={orders}
        keyExtractor={(item) => item.order_id}
        renderItem={renderOrder}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        // Clear the tab bar and the gesture pill below it.
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}
        ListEmptyComponent={
          <View style={[styles.center, { backgroundColor: colors.bg }]}>
            <Text style={[styles.emptyText, { color: colors.textLight }]}>No orders yet</Text>
          </View>
        }
      />

      {/* ─── Order Detail Modal ────────────────────────────────────── */}
      <Modal visible={!!selectedOrder} animationType="slide" transparent>
        <View style={[styles.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          {detailLoading ? (
            <View style={[styles.detailLoadingContainer, { backgroundColor: colors.bgCard }]}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={[styles.detailLoadingText, { color: colors.textMuted }]}>
                Loading order details...
              </Text>
            </View>
          ) : orderDetail ? (
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              refreshControl={
                <RefreshControl
                  refreshing={detailRefreshing}
                  onRefresh={async () => {
                    setDetailRefreshing(true);
                    try {
                      const res = await orderAPI.getById(orderDetail.order_id);
                      setOrderDetail(res.data.order || orderDetail);
                    } catch {
                      // Keep existing detail on failure
                    } finally {
                      setDetailRefreshing(false);
                    }
                  }}
                  tintColor={colors.primary}
                />
              }
            >
              <View style={[styles.detailCard, { backgroundColor: colors.bgCard }]}>
                {/* Close button */}
                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={() => { setSelectedOrder(null); setOrderDetail(null); }}
                >
                  <Text style={[styles.closeBtnText, { color: colors.textMuted }]}>✕ Close</Text>
                </TouchableOpacity>

                {/* Header */}
                <Text style={[styles.detailTitle, { color: colors.text }]}>
                  Order Details
                </Text>
                <View style={[styles.detailStatusRow, { backgroundColor: statusConfig[orderDetail.status]?.bg || '#f1f5f9' }]}>
                  <Text style={[styles.detailStatusText, { color: statusConfig[orderDetail.status]?.text || '#334155' }]}>
                    {getStatusIcon(orderDetail.status)} {capitalize(orderDetail.status)}
                  </Text>
                  {orderDetail.updated_at && (
                    <Text style={[styles.detailUpdatedAt, { color: statusConfig[orderDetail.status]?.text || '#64748b' }]}>
                      Updated {formatDateTime(orderDetail.updated_at)}
                    </Text>
                  )}
                </View>

                {/* Info */}
                <View style={styles.detailInfo}>
                  <InfoRow label="Client" value={orderDetail.client_name} colors={colors} />
                  {orderDetail.client_contact ? (
                    <InfoRow label="Contact" value={orderDetail.client_contact} colors={colors} />
                  ) : null}
                  {orderDetail.client_address ? (
                    <InfoRow label="Address" value={orderDetail.client_address} colors={colors} />
                  ) : null}
                  <InfoRow label="Order ID" value={orderDetail.order_id?.slice(0, 8) + '...'} colors={colors} />
                  <InfoRow label="Date" value={formatDateTime(orderDetail.created_at)} colors={colors} />
                  {orderDetail.remarks ? (
                    <InfoRow label="Remarks" value={orderDetail.remarks} colors={colors} />
                  ) : null}
                </View>

                {/* Status Timeline */}
                <View style={[styles.timelineSection, { backgroundColor: colors.bgSecondary, borderColor: colors.border }]}>
                  <Text style={[styles.timelineHeading, { color: colors.text }]}>
                    📋 Status Timeline
                  </Text>

                  <View style={styles.timelineContainer}>
                    {/* Vertical line */}
                    <View style={[styles.timelineLine, { backgroundColor: colors.borderLight }]} />

                    {/* Order placed — initial event */}
                    <TimelineAndroid
                      icon="📋"
                      label="Order placed"
                      subtitle="Pending"
                      time={formatDateTime(orderDetail.created_at)}
                      colors={colors}
                    />

                    {/* Status changes from history */}
                    {(orderDetail.statusHistory || []).map((entry, idx) => (
                      <TimelineAndroid
                        key={entry.log_id || idx}
                        icon={getStatusIcon(entry.new_status)}
                        label={capitalize(entry.new_status)}
                        subtitle={entry.old_status
                          ? `${capitalize(entry.old_status)} → ${capitalize(entry.new_status)}`
                          : capitalize(entry.new_status)}
                        time={formatDateTime(entry.created_at)}
                        isActive={entry.new_status === orderDetail.status}
                        colors={colors}
                      />
                    ))}
                  </View>
                </View>

                {/* Items */}
                <Text style={[styles.itemsHeading, { color: colors.text }]}>
                  Items ({orderDetail.items?.length || 0})
                </Text>
                {(orderDetail.items || []).map((item, idx) => (
                  <View key={idx} style={[styles.detailItemRow, { borderBottomColor: colors.borderLight }]}>
                    <View style={styles.detailItemInfo}>
                      <Text style={[styles.detailItemName, { color: colors.text }]}>
                        {item.item_name || 'Item'}
                      </Text>
                      <Text style={[styles.detailItemQty, { color: colors.textMuted }]}>
                        × {item.quantity}
                      </Text>
                    </View>
                    <Text style={[styles.detailItemPrice, { color: colors.text }]}>
                      ₹{parseFloat(item.unit_price).toFixed(2)}
                    </Text>
                  </View>
                ))}

                {/* Total */}
                <View style={[styles.detailTotalRow, { borderTopColor: colors.border }]}>
                  <Text style={[styles.detailTotalLabel, { color: colors.textSecondary }]}>Total</Text>
                  <Text style={[styles.detailTotalValue, { color: colors.primary }]}>
                    ₹{calcTotal(orderDetail.items).toFixed(2)}
                  </Text>
                </View>

                <TouchableOpacity
                  style={[styles.closeDetailBtn, { backgroundColor: colors.primary }]}
                  onPress={() => { setSelectedOrder(null); setOrderDetail(null); }}
                >
                  <Text style={styles.closeDetailBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

// ─── Helper Components ─────────────────────────────────────────────────

function InfoRow({ label, value, colors }) {
  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: colors.text }]}>{value || '—'}</Text>
    </View>
  );
}

function TimelineAndroid({ icon, label, subtitle, time, isActive, colors }) {
  return (
    <View style={styles.timelineItem}>
      {/* Dot */}
      <View
        style={[
          styles.timelineDot,
          {
            width: isActive ? 14 : 10,
            height: isActive ? 14 : 10,
            backgroundColor: isActive ? '#6366f1' : colors.borderLight,
            borderColor: isActive ? '#6366f1' : 'transparent',
          },
        ]}
      />
      {/* Content */}
      <View style={[styles.timelineContent, isActive && { backgroundColor: 'rgba(99,102,241,0.08)', borderRadius: 8, padding: 8, marginLeft: 4 }]}>
        <View style={styles.timelineContentRow}>
          <Text style={styles.timelineIcon}>{icon}</Text>
          <View style={{ flex: 1 }}>
            <Text style={[styles.timelineLabel, { color: isActive ? '#4338ca' : colors.text, fontWeight: isActive ? '700' : '500' }]}>
              {label}
            </Text>
            {subtitle ? (
              <Text style={[styles.timelineSubtitle, { color: colors.textMuted }]}>{subtitle}</Text>
            ) : null}
          </View>
          <Text style={[styles.timelineTime, { color: colors.textLight }]}>{time}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  heading: { fontSize: 24, fontWeight: '700', paddingHorizontal: 20, marginBottom: 12 },
  inputLabel: { fontSize: 13, fontWeight: '600', marginHorizontal: 16, marginBottom: 6 },
  searchContainer: { paddingHorizontal: 16, marginBottom: 8 },
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 15 },
  list: { padding: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 60 },
  emptyText: { fontSize: 15 },

  // ─── Order Card ──────────────────────────────────────────────────
  card: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  clientName: { fontSize: 17, fontWeight: '700' },
  contact: { fontSize: 13, marginTop: 2 },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    marginLeft: 8,
  },
  statusText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },

  // Items preview
  itemsPreview: { marginBottom: 10 },
  remarksPreview: {
    fontSize: 12, fontStyle: 'italic', marginBottom: 10,
    paddingLeft: 8, borderLeftWidth: 2,
  },
  itemLine: { fontSize: 14, marginVertical: 1 },
  moreItems: { fontSize: 13, fontStyle: 'italic', marginTop: 2 },

  // Footer
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
  },
  date: { fontSize: 12 },
  updatedAt: { fontSize: 10, marginTop: 2 },
  totals: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemCount: { fontSize: 12 },
  total: { fontSize: 16, fontWeight: '800' },

  // ─── Detail Modal ─────────────────────────────────────────────────
  modalOverlay: { flex: 1, justifyContent: 'center' },
  modalScroll: { flex: 1 },
  modalScrollContent: { padding: 16, justifyContent: 'center', flexGrow: 1 },
  detailLoadingContainer: {
    marginHorizontal: 20, borderRadius: 20, padding: 40, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  detailLoadingText: { marginTop: 12, fontSize: 15 },
  detailCard: {
    borderRadius: 20, padding: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  closeBtn: { alignSelf: 'flex-end', padding: 4 },
  closeBtnText: { fontSize: 15, fontWeight: '500' },
  detailTitle: { fontSize: 20, fontWeight: '700', marginBottom: 8 },
  detailStatusRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 14,
  },
  detailStatusText: { fontSize: 15, fontWeight: '700' },
  detailUpdatedAt: { fontSize: 11, fontWeight: '500' },

  // Info rows
  detailInfo: { marginBottom: 14 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 3 },
  infoLabel: { fontSize: 14, fontWeight: '500' },
  infoValue: { fontSize: 14, fontWeight: '600', textAlign: 'right', flex: 1, marginLeft: 12 },

  // Timeline
  timelineSection: {
    borderRadius: 12, padding: 14, marginBottom: 14, borderWidth: 1,
  },
  timelineHeading: { fontSize: 15, fontWeight: '700', marginBottom: 10 },
  timelineContainer: { position: 'relative', paddingLeft: 24 },
  timelineLine: {
    position: 'absolute', left: 6, top: 6, bottom: 6, width: 2, borderRadius: 1,
  },
  timelineItem: { position: 'relative', marginBottom: 10, flexDirection: 'row', alignItems: 'flex-start' },
  timelineDot: {
    borderRadius: 7, borderWidth: 2, marginTop: 5, marginRight: 8, zIndex: 1,
  },
  timelineContent: { flex: 1 },
  timelineContentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  timelineIcon: { fontSize: 14, marginTop: 1 },
  timelineLabel: { fontSize: 14, lineHeight: 18 },
  timelineSubtitle: { fontSize: 12, marginTop: 1, lineHeight: 16 },
  timelineTime: { fontSize: 10, whiteSpace: 'nowrap', marginTop: 1 },

  // Items in detail
  itemsHeading: { fontSize: 16, fontWeight: '700', marginBottom: 8, marginTop: 4 },
  detailItemRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  detailItemInfo: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  detailItemName: { fontSize: 14, fontWeight: '500' },
  detailItemQty: { fontSize: 13, marginLeft: 6 },
  detailItemPrice: { fontSize: 14, fontWeight: '600' },

  // Total
  detailTotalRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingVertical: 12, marginTop: 4, borderTopWidth: 1,
  },
  detailTotalLabel: { fontSize: 15, fontWeight: '600' },
  detailTotalValue: { fontSize: 18, fontWeight: '800' },

  // Close button
  closeDetailBtn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 14 },
  closeDetailBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
