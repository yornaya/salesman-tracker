import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  Modal,
  FlatList,
  SectionList,
  Image,
  Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { orderAPI, catalogAPI, clientAPI } from '../services/api';
import { mediaUrl } from '../constants/media';

import { KIND_FILTERS, DEFAULT_KIND, KIND_ICON, groupByCategory } from '../constants/catalogue';

// Mirrors the server's validator, so the field stops before a 400 does.
const MAX_REMARKS = 500;

// Storefront photo in the details popup: a square, sized to the screen but
// capped so it stays a sensible size on tablets.
const SCREEN_WIDTH = Dimensions.get('window').width;
const DETAIL_IMAGE_SIZE = Math.min(SCREEN_WIDTH - 88, 300);

export default function OrderScreen({ navigation }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  // Orders are placed against the merchant's vetted client book — a salesman
  // picks from it and cannot type client details of their own.
  const [selectedClient, setSelectedClient] = useState(null);
  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientsError, setClientsError] = useState('');
  const [showClientPicker, setShowClientPicker] = useState(false);
  const [showClientDetails, setShowClientDetails] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(false);

  // Product selection modal
  const [showProductPicker, setShowProductPicker] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [productPickerLoading, setProductPickerLoading] = useState(false);
  const [kindFilter, setKindFilter] = useState(DEFAULT_KIND);
  const [addQuantity, setAddQuantity] = useState('1');
  const [productSearch, setProductSearch] = useState('');

  // Order summary modal
  const [showSummary, setShowSummary] = useState(false);
  const [lastOrder, setLastOrder] = useState(null);

  useEffect(() => {
    // Every open, not just the first. Guarded on an empty catalogue this ran
    // once per app launch, so anything the merchant added or repriced on the
    // website stayed invisible here until the app was restarted.
    if (showProductPicker) {
      fetchCatalog();
    }
  }, [showProductPicker]);

  useEffect(() => {
    fetchClients();
  }, []);

  const fetchClients = async () => {
    setClientsLoading(true);
    setClientsError('');
    try {
      // The server already filters to this merchant's *active* clients for
      // employee tokens, so whatever comes back is orderable.
      const res = await clientAPI.list();
      setClients(res.data.clients || []);
    } catch (err) {
      setClientsError(
        err.response?.data?.error || 'Could not load clients. Pull to retry.'
      );
    } finally {
      setClientsLoading(false);
    }
  };

  const fetchCatalog = async () => {
    setProductPickerLoading(true);
    try {
      // Everything sellable, already priced by the server — including each
      // bundle's discount and how many of it the parts on hand allow.
      const res = await catalogAPI.list();
      setCatalog(res.data.items || []);
    } catch (err) {
      Alert.alert('Error', 'Failed to load the catalogue');
    } finally {
      setProductPickerLoading(false);
    }
  };

  /**
   * A cart line is identified by kind AND id: a service and a product could
   * in principle share an id, and a bundle is a different line from the parts
   * inside it.
   */
  const addToCart = (item) => {
    const qty = parseInt(addQuantity, 10) || 1;
    const existing = cart.findIndex((c) => c.kind === item.kind && c.id === item.id);

    if (existing >= 0) {
      const updated = [...cart];
      updated[existing] = {
        ...updated[existing],
        quantity: String(parseInt(updated[existing].quantity, 10) + qty),
      };
      setCart(updated);
    } else {
      setCart([
        ...cart,
        {
          kind: item.kind,
          id: item.id,
          name: item.name,
          price: item.price,
          savings: item.savings,
          // null for services and labour-only bundles: not stock-tracked,
          // which is not the same as none left.
          stock: item.stock,
          components: item.components,
          quantity: String(qty),
        },
      ]);
    }
    setAddQuantity('1');
  };

  const updateQuantity = (index, value) => {
    const updated = [...cart];
    updated[index] = { ...updated[index], quantity: value };
    setCart(updated);
  };

  const removeItem = (index) => {
    setCart(cart.filter((_, i) => i !== index));
  };

  const filteredClients = clientSearch.trim()
    ? clients.filter((c) => {
        const needle = clientSearch.trim().toLowerCase();
        return (
          c.business_name.toLowerCase().includes(needle) ||
          c.phone_number.toLowerCase().includes(needle) ||
          (c.address || '').toLowerCase().includes(needle)
        );
      })
    : clients;

  // Dynamic totals
  const totalItems = cart.reduce((sum, item) => sum + (parseInt(item.quantity, 10) || 0), 0);
  const totalAmount = cart.reduce(
    (sum, item) => sum + (parseFloat(item.price) || 0) * (parseInt(item.quantity, 10) || 0),
    0
  );

  const handlePlaceOrder = async () => {
    if (!selectedClient) {
      Alert.alert('Error', 'Please select a client for this order');
      return;
    }

    if (cart.length === 0) {
      Alert.alert('Error', 'Add at least one item to the order');
      return;
    }

    const items = cart.map((item) => ({
      kind: item.kind,
      id: item.id,
      quantity: parseInt(item.quantity, 10) || 1,
    }));

    setLoading(true);
    try {
      const res = await orderAPI.placeOrder({
        clientId: selectedClient.client_id,
        items,
        // Optional: omitted entirely when blank, so the column stays NULL.
        ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
      });

      const order = res.data.order;
      // Match items by product_id so order doesn't depend on cart index
      setLastOrder({
        ...order,
        items: order.items.map((oi) => {
          const cartItem = cart.find(
            (c) => c.id === (oi.product_id || oi.service_id || oi.bundle_id)
          );
          return {
            ...oi,
            item_name: cartItem?.name || oi.item_name || 'Item',
            unit_price: parseFloat(oi.unit_price ?? cartItem?.price ?? 0),
            quantity: parseInt(cartItem?.quantity || oi.quantity || 0, 10),
          };
        }),
        client_name: selectedClient.business_name,
        client_contact: selectedClient.phone_number,
      });
      setShowSummary(true);
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to place order';
      Alert.alert('Error', msg);
    } finally {
      setLoading(false);
    }
  };

  const closeSummary = () => {
    setShowSummary(false);
    setLastOrder(null);
    setCart([]);
    setSelectedClient(null);
    setRemarks('');
    navigation.navigate('My Orders');
  };

  const openProductPicker = () => {
    setAddQuantity('1');
    setShowProductPicker(true);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.bg }]}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 40 },
      ]}
    >
      <Text style={[styles.heading, { color: colors.text }]}>New Order</Text>

      {/* Client — chosen from the merchant's list, never typed */}
      <View style={[styles.section, { backgroundColor: colors.bgCard }]}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Client</Text>

        {clientsLoading ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} />
        ) : clientsError ? (
          <View>
            <Text style={[styles.clientError, { color: colors.danger }]}>{clientsError}</Text>
            <TouchableOpacity
              style={[styles.browseBtn, { backgroundColor: colors.bgPrimaryLight }]}
              onPress={fetchClients}
            >
              <Text style={[styles.browseBtnText, { color: colors.primary }]}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : clients.length === 0 ? (
          <Text style={[styles.clientEmpty, { color: colors.textMuted }]}>
            Your merchant has not added any clients yet. Orders can only be placed
            for clients on their approved list.
          </Text>
        ) : (
          // A plain View, not a TouchableOpacity: the row holds two separate
          // targets — picking a different client, and viewing this one's
          // details — and nesting them would make the hit areas ambiguous.
          <View
            style={[styles.clientSelect, { backgroundColor: colors.bgSecondary, borderColor: colors.border }]}
          >
            {selectedClient ? (
              <View style={styles.clientRow}>
                <TouchableOpacity
                  style={styles.clientPickArea}
                  onPress={() => { setClientSearch(''); setShowClientPicker(true); }}
                  accessibilityLabel={`Selected client ${selectedClient.business_name}. Tap to change.`}
                >
                  {selectedClient.imageUrl ? (
                    <Image
                      source={{ uri: mediaUrl(selectedClient.imageUrl) }}
                      style={styles.clientThumb}
                    />
                  ) : (
                    <View style={[styles.clientThumb, styles.clientThumbEmpty, { backgroundColor: colors.bgMuted }]}>
                      <Text style={{ fontSize: 18 }}>🏪</Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.clientName, { color: colors.text }]} numberOfLines={1}>
                      {selectedClient.business_name}
                    </Text>
                    <Text style={[styles.clientMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      {selectedClient.phone_number}
                      {selectedClient.address ? ` · ${selectedClient.address}` : ''}
                    </Text>
                  </View>
                  <Text style={[styles.clientChevron, { color: colors.textMuted }]}>▾</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.detailsBtn, { borderColor: colors.borderPrimary, backgroundColor: colors.bgPrimaryLight }]}
                  onPress={() => setShowClientDetails(true)}
                  accessibilityLabel={`View details for ${selectedClient.business_name}`}
                >
                  <Text style={[styles.detailsBtnText, { color: colors.primary }]}>Details</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.clientRow}
                onPress={() => { setClientSearch(''); setShowClientPicker(true); }}
              >
                <Text style={[styles.clientPlaceholder, { color: colors.textLight }]}>
                  Select a client *
                </Text>
                <Text style={[styles.clientChevron, { color: colors.textMuted }]}>▾</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {/* Cart */}
      <View style={[styles.section, { backgroundColor: colors.bgCard }]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Order Items</Text>
        </View>

        {cart.length === 0 ? (
          <View style={styles.emptyCart}>
            <Text style={[styles.emptyText, { color: colors.textLight }]}>No items added yet</Text>
            <TouchableOpacity style={[styles.browseBtn, { backgroundColor: colors.bgPrimaryLight }]} onPress={openProductPicker}>
              <Text style={[styles.browseBtnText, { color: colors.primary }]}>Browse & Add Products</Text>
            </TouchableOpacity>
          </View>
        ) : (
          cart.map((item, index) => (
            <View key={`${item.kind}-${item.id}-${index}`} style={[styles.cartItem, { borderBottomColor: colors.borderLight }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.cartItemName, { color: colors.text }]}>
                  {KIND_ICON[item.kind] || ''} {item.name || 'Item'}
                </Text>
                {item.price && (
                  <Text style={[styles.cartItemPrice, { color: colors.textMuted }]}>
                    ₹{parseFloat(item.price).toFixed(2)}
                    {parseFloat(item.savings || 0) > 0 &&
                      ` · saves ₹${parseFloat(item.savings).toFixed(2)}`}
                  </Text>
                )}
                {item.kind === 'bundle' && item.components?.length > 0 && (
                  <Text style={[styles.cartItemBundle, { color: colors.textLight }]} numberOfLines={2}>
                    {item.components.map((c) => `${c.name} ×${c.quantity}`).join(', ')}
                  </Text>
                )}
              </View>
              <TextInput
                style={[styles.qtyInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                value={item.quantity}
                onChangeText={(v) => updateQuantity(index, v)}
                keyboardType="number-pad"
                accessibilityLabel="Quantity"
              />
              <TouchableOpacity onPress={() => removeItem(index)} style={styles.removeBtn}>
                <Text style={[styles.removeText, { color: colors.danger }]}>✕</Text>
              </TouchableOpacity>
            </View>
          ))
        )}

        {cart.length > 0 && (
          <>
            {/* Dynamic totals summary */}
            <View style={[styles.totalsBar, { backgroundColor: colors.bgPrimaryLight, borderColor: colors.borderPrimary }]}>
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, { color: colors.primary }]}>Total Items:</Text>
                <Text style={[styles.totalValue, { color: colors.primary }]}>{totalItems}</Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={[styles.totalLabel, { color: colors.primary }]}>Total Amount:</Text>
                <Text style={[styles.totalValue, { color: colors.primary }]}>₹{totalAmount.toFixed(2)}</Text>
              </View>
            </View>

            <TouchableOpacity style={styles.addMoreBtn} onPress={openProductPicker}>
              <Text style={[styles.addMoreText, { color: colors.primary }]}>+ Add Items</Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Remarks — optional note that travels with the order */}
      <View style={[styles.section, { backgroundColor: colors.bgCard }]}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Remarks (optional)</Text>
        <TextInput
          style={[
            styles.remarksInput,
            { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text },
          ]}
          value={remarks}
          onChangeText={setRemarks}
          multiline
          numberOfLines={3}
          maxLength={MAX_REMARKS}
          textAlignVertical="top"
          accessibilityLabel="Remarks"
        />
        <Text style={[styles.remarksCount, { color: colors.textMuted }]}>
          {remarks.length}/{MAX_REMARKS}
        </Text>
      </View>

      {/* Place Order */}
      <TouchableOpacity
        style={[styles.placeOrderBtn, { backgroundColor: colors.primary }, loading && styles.disabledBtn]}
        onPress={handlePlaceOrder}
        disabled={loading || cart.length === 0}
      >
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.placeOrderText}>Place Order ({totalItems} item{totalItems !== 1 ? 's' : ''})</Text>
        )}
      </TouchableOpacity>

      {/* Client Details Modal — storefront photo, then the details */}
      <Modal
        visible={showClientDetails && !!selectedClient}
        animationType="fade"
        transparent
        onRequestClose={() => setShowClientDetails(false)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          <ScrollView
            contentContainerStyle={styles.detailScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.detailCard, { backgroundColor: colors.bgCard }]}>
              <Text style={[styles.detailTitle, { color: colors.text }]} numberOfLines={2}>
                {selectedClient?.business_name}
              </Text>

              {/* Square by construction so a tall or wide photo is cropped to
                  fill rather than letterboxed into an odd shape. */}
              <View style={styles.detailImageWrap}>
                {selectedClient?.imageUrl ? (
                  <Image
                    source={{ uri: mediaUrl(selectedClient.imageUrl) }}
                    style={styles.detailImage}
                    resizeMode="cover"
                    accessibilityLabel={`Storefront of ${selectedClient.business_name}`}
                  />
                ) : (
                  <View style={[styles.detailImage, styles.detailImageEmpty, { backgroundColor: colors.bgMuted }]}>
                    <Text style={{ fontSize: 46 }}>🏪</Text>
                    <Text style={[styles.detailNoPhoto, { color: colors.textMuted }]}>
                      No storefront photo
                    </Text>
                  </View>
                )}
              </View>

              <View style={[styles.detailRows, { borderTopColor: colors.border }]}>
                <DetailRow label="Phone" value={selectedClient?.phone_number} colors={colors} />
                <DetailRow label="Address" value={selectedClient?.address || '—'} colors={colors} />
                <DetailRow
                  label="Location"
                  value={
                    selectedClient
                      ? `${Number(selectedClient.latitude).toFixed(6)}, ${Number(selectedClient.longitude).toFixed(6)}`
                      : '—'
                  }
                  colors={colors}
                  mono
                />
              </View>

              <TouchableOpacity
                style={[styles.detailClose, { backgroundColor: colors.primary }]}
                onPress={() => setShowClientDetails(false)}
              >
                <Text style={styles.detailCloseText}>Close</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Client Picker Modal */}
      <Modal visible={showClientPicker} animationType="slide" transparent onRequestClose={() => setShowClientPicker(false)}>
        <View style={[styles.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          <View style={[styles.pickerCard, { backgroundColor: colors.bgCard }]}>
            <Text style={[styles.pickerTitle, { color: colors.text }]}>Select Client</Text>

            <Text style={[styles.pickerLabel, { color: colors.textSecondary }]}>
              Search by name, phone or address
            </Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
              accessibilityLabel="Search clients by name, phone or address"
              value={clientSearch}
              onChangeText={setClientSearch}
            />

            <FlatList
              data={filteredClients}
              keyExtractor={(item) => item.client_id}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={[styles.clientEmpty, { color: colors.textMuted }]}>
                  No clients match that search.
                </Text>
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[styles.clientOption, { borderBottomColor: colors.border }]}
                  onPress={() => { setSelectedClient(item); setShowClientPicker(false); }}
                >
                  {item.imageUrl ? (
                    <Image source={{ uri: mediaUrl(item.imageUrl) }} style={styles.clientThumb} />
                  ) : (
                    <View style={[styles.clientThumb, styles.clientThumbEmpty, { backgroundColor: colors.bgMuted }]}>
                      <Text style={{ fontSize: 18 }}>🏪</Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.clientName, { color: colors.text }]} numberOfLines={1}>
                      {item.business_name}
                    </Text>
                    <Text style={[styles.clientMeta, { color: colors.textMuted }]} numberOfLines={1}>
                      {item.phone_number}
                      {item.address ? ` · ${item.address}` : ''}
                    </Text>
                  </View>
                  {selectedClient?.client_id === item.client_id && (
                    <Text style={{ color: colors.primary, fontWeight: '700' }}>✓</Text>
                  )}
                </TouchableOpacity>
              )}
            />

            <TouchableOpacity style={styles.pickerCancel} onPress={() => setShowClientPicker(false)}>
              <Text style={[styles.pickerCancelText, { color: colors.textMuted }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Order Summary Modal */}
      <Modal visible={showSummary} animationType="slide" transparent>
        <View style={[styles.modalOverlay, { backgroundColor: colors.modalOverlay }]}>
          <ScrollView style={styles.summaryScroll} contentContainerStyle={styles.summaryContent}>
            <View style={[styles.summaryCard, { backgroundColor: colors.bgCard }]}>
              <Text style={styles.summaryEmoji}>✅</Text>
              <Text style={[styles.summaryTitle, { color: colors.success }]}>Order Placed!</Text>

              <View style={styles.summaryDetails}>
                <DetailRow label="Client Name" value={lastOrder?.client_name} colors={colors} />
                <DetailRow label="Phone Number" value={lastOrder?.client_contact} colors={colors} />
                <DetailRow
                  label="Order ID"
                  value={lastOrder?.order_id?.slice(0, 8).toUpperCase()}
                  mono
                  colors={colors}
                />
                <DetailRow
                  label="Date & Time"
                  value={lastOrder?.created_at
                    ? new Date(lastOrder.created_at).toLocaleString('en-IN')
                    : new Date().toLocaleString('en-IN')
                  }
                  colors={colors}
                />
                {!!lastOrder?.remarks && (
                  <DetailRow label="Remarks" value={lastOrder.remarks} colors={colors} />
                )}
              </View>

              <Text style={[styles.billHeading, { color: colors.text }]}>📋 Itemised Bill</Text>
              {(lastOrder?.items || []).map((item, idx) => (
                <View key={idx} style={[styles.billRow, { borderBottomColor: colors.borderLight }]}>
                  <Text style={[styles.billItemName, { color: colors.textSecondary }]}>{item.item_name || 'Item'}</Text>
                  <Text style={[styles.billQty, { color: colors.textMuted }]}>×{item.quantity}</Text>
                  <Text style={[styles.billPrice, { color: colors.text }]}>
                    ₹{(parseFloat(item.unit_price) * item.quantity).toFixed(2)}
                  </Text>
                </View>
              ))}

              <View style={[styles.billTotal, { borderTopColor: colors.border }]}>
                <Text style={[styles.billTotalLabel, { color: colors.text }]}>Total</Text>
                <Text style={[styles.billTotalValue, { color: colors.primary }]}>
                  ₹{(lastOrder?.items || []).reduce(
                    (s, i) => s + (parseFloat(i.unit_price) || 0) * (i.quantity || 0),
                    0
                  ).toFixed(2)}
                </Text>
              </View>

              <TouchableOpacity style={[styles.doneBtn, { backgroundColor: colors.primary }]} onPress={closeSummary}>
                <Text style={styles.doneBtnText}>Done</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Product Selection Modal */}
      {/* Translucent on both edges so the sheet owns the whole screen. An
          Android modal window stops short of the system bars by default, and
          the tab bar underneath then showed through and clipped the last row
          of the list. */}
      <Modal
        visible={showProductPicker}
        animationType="slide"
        transparent
        statusBarTranslucent
        navigationBarTranslucent
      >
        <View style={[styles.modalOverlayBottom, { backgroundColor: colors.modalOverlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.bgCard }]}>
            <View style={[styles.modalHeader, { borderBottomColor: colors.borderLight }]}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>Select Products</Text>
              <TouchableOpacity onPress={() => setShowProductPicker(false)}>
                <Text style={[styles.modalClose, { color: colors.textLight }]}>✕</Text>
              </TouchableOpacity>
            </View>

            {productPickerLoading ? (
              <View style={styles.modalCenter}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : (
              <>
                <View style={styles.modalSearchRow}>
                  <TextInput
                    style={[styles.modalSearchInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                    accessibilityLabel="Search products by name or category"
                    value={productSearch}
                    onChangeText={setProductSearch}
                  />
                  {productSearch.length > 0 && (
                    <TouchableOpacity onPress={() => setProductSearch('')} style={{ padding: 8 }}>
                      <Text style={{ fontSize: 16, color: colors.textLight, fontWeight: '600' }}>✕</Text>
                    </TouchableOpacity>
                  )}
                  <View style={styles.modalQtyCol}>
                    <Text style={[styles.qtyLabel, { color: colors.textSecondary }]}>Qty:</Text>
                    <TextInput
                      style={[styles.qtySelectorInput, { backgroundColor: colors.bgSecondary, borderColor: colors.border, color: colors.text }]}
                      value={addQuantity}
                      onChangeText={setAddQuantity}
                      keyboardType="number-pad"
                      accessibilityLabel="Quantity to add"
                    />
                  </View>
                </View>

                {/* Kind filter — parts, labour and bundles in one list, or one
                    kind at a time. */}
                <View style={styles.kindFilterRow}>
                  {KIND_FILTERS.map((f) => (
                    <TouchableOpacity
                      key={f.key}
                      onPress={() => setKindFilter(f.key)}
                      style={[
                        styles.kindChip,
                        {
                          backgroundColor: kindFilter === f.key ? colors.bgPrimaryLight : colors.bgSecondary,
                          borderColor: kindFilter === f.key ? colors.borderPrimary : colors.border,
                        },
                      ]}
                      accessibilityLabel={`Show ${f.label}`}
                    >
                      <Text
                        style={[
                          styles.kindChipText,
                          { color: kindFilter === f.key ? colors.primary : colors.textMuted },
                        ]}
                      >
                        {f.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <SectionList
                  sections={(() => {
                    const q = productSearch.trim().toLowerCase();
                    const matching = catalog.filter((i) => {
                      if (i.kind !== kindFilter) return false;
                      if (!q) return true;
                      return (
                        i.name.toLowerCase().includes(q) ||
                        (i.category && i.category.toLowerCase().includes(q))
                      );
                    });
                    // Already in category-then-name order from the server.
                    return groupByCategory(matching);
                  })()}
                  renderSectionHeader={({ section }) => (
                    <Text style={[styles.pickerSectionHeader, { color: colors.textMuted, backgroundColor: colors.bgCard }]}>
                      {section.title}
                    </Text>
                  )}
                  stickySectionHeadersEnabled
                  keyExtractor={(item) => `${item.kind}-${item.id}`}
                  style={styles.productList}
                  // Scroll the last row clear of the gesture bar.
                  contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
                  renderItem={({ item }) => {
                    // stock === null means not stock-tracked (labour), which is
                    // very different from none left.
                    const soldOut = item.stock === 0;
                    return (
                      <TouchableOpacity
                        style={[styles.productOption, { borderBottomColor: colors.borderLight }, soldOut && styles.productOptionDisabled]}
                        onPress={() => !soldOut && addToCart(item)}
                        disabled={soldOut}
                      >
                        <View style={styles.productOptionInfo}>
                          <Text style={[styles.productOptionName, { color: colors.text }]}>
                            {KIND_ICON[item.kind]} {item.name}
                          </Text>
                          <Text style={[styles.productOptionDetail, { color: colors.textMuted }]}>
                            ₹{parseFloat(item.price).toFixed(2)}
                            {item.stock === null
                              ? ''
                              : ` · ${soldOut ? 'Out of stock' : `${item.stock} available`}`}
                            {item.duration_minutes ? ` · ~${item.duration_minutes} min` : ''}
                          </Text>
                          {parseFloat(item.savings || 0) > 0 && (
                            <Text style={[styles.productOptionSaving, { color: colors.success }]}>
                              was ₹{parseFloat(item.list_total).toFixed(2)} — saves ₹{parseFloat(item.savings).toFixed(2)}
                            </Text>
                          )}
                          {item.kind === 'bundle' && item.components?.length > 0 && (
                            <Text style={[styles.productOptionBundle, { color: colors.textLight }]} numberOfLines={2}>
                              {item.components.map((c) => `${c.name} ×${c.quantity}`).join(', ')}
                            </Text>
                          )}
                        </View>
                        <Text style={[styles.productOptionAdd, { color: soldOut ? colors.textLight : colors.primary }]}>+</Text>
                      </TouchableOpacity>
                    );
                  }}
                  ListEmptyComponent={
                    <Text style={[styles.modalEmptyText, { color: colors.textLight }]}>Nothing to show here</Text>
                  }
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function DetailRow({ label, value, mono, colors }) {
  if (!value || !colors) return null;
  return (
    <View style={[styles.detailRow, { borderBottomColor: colors.borderLight }]}>
      <Text style={[styles.detailLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: colors.text }, mono && { fontFamily: 'monospace', fontSize: 13 }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { paddingHorizontal: 20 },
  heading: { fontSize: 24, fontWeight: '700', color: '#0f172a', marginBottom: 20 },
  section: {
    backgroundColor: '#fff', borderRadius: 12, padding: 16, marginBottom: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 4, elevation: 2,
  },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '600', color: '#334155', marginBottom: 8 },
  input: {
    backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, marginBottom: 8,
  },
  clientSelect: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 12 },
  clientRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  clientThumb: { width: 44, height: 44, borderRadius: 8 },
  clientThumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  clientName: { fontSize: 15, fontWeight: '600' },
  clientMeta: { fontSize: 12, marginTop: 2 },
  clientPlaceholder: { fontSize: 15, flex: 1 },
  clientChevron: { fontSize: 14, marginLeft: 6 },
  clientEmpty: { fontSize: 13, lineHeight: 19, paddingVertical: 12, textAlign: 'center' },
  clientError: { fontSize: 13, marginBottom: 10 },
  clientOption: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 12, borderBottomWidth: 1,
  },
  clientPickArea: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  detailsBtn: {
    marginLeft: 10, paddingHorizontal: 12, paddingVertical: 7,
    borderRadius: 8, borderWidth: 1,
  },
  detailsBtnText: { fontSize: 13, fontWeight: '700' },

  detailScrollContent: { padding: 24, flexGrow: 1, justifyContent: 'center' },
  detailCard: { borderRadius: 20, padding: 22, alignItems: 'center' },
  detailTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center', marginBottom: 16 },
  detailImageWrap: { alignItems: 'center', justifyContent: 'center' },
  detailImage: {
    width: DETAIL_IMAGE_SIZE,
    height: DETAIL_IMAGE_SIZE,
    borderRadius: 14,
  },
  detailImageEmpty: { alignItems: 'center', justifyContent: 'center' },
  detailNoPhoto: { fontSize: 13, marginTop: 8 },
  detailRows: { alignSelf: 'stretch', marginTop: 20, paddingTop: 16, borderTopWidth: 1 },
  detailClose: {
    alignSelf: 'stretch', borderRadius: 10, paddingVertical: 13,
    alignItems: 'center', marginTop: 6,
  },
  detailCloseText: { color: '#fff', fontSize: 16, fontWeight: '600' },

  // A floating card, matching summaryCard and detailCard. It used to round
  // only its top corners — a bottom-sheet shape — but the overlay centres it
  // vertically, so the square bottom edge just looked like a mistake.
  pickerCard: {
    maxHeight: '80%',
    borderRadius: 20,
    padding: 20,
    marginHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  pickerLabel: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  pickerTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  pickerCancel: { alignItems: 'center', paddingVertical: 14 },
  pickerCancelText: { fontSize: 15, fontWeight: '500' },
  phoneInput: {
    flex: 1, paddingHorizontal: 12, paddingVertical: 12, fontSize: 15,
  },
  emptyCart: { alignItems: 'center', paddingVertical: 20 },
  emptyText: { color: '#94a3b8', marginBottom: 12 },
  browseBtn: { backgroundColor: '#eef2ff', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },
  browseBtnText: { color: '#6366f1', fontWeight: '600' },
  addMoreBtn: { marginTop: 8, alignItems: 'center', paddingVertical: 8 },
  addMoreText: { color: '#6366f1', fontWeight: '600', fontSize: 14 },
  cartItem: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  cartItemName: { fontSize: 15, fontWeight: '500', color: '#0f172a' },
  cartItemPrice: { fontSize: 13, color: '#64748b', marginTop: 2 },
  qtyInput: {
    width: 60, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 6, textAlign: 'center', fontSize: 15, marginHorizontal: 8,
  },
  removeBtn: { padding: 6 },
  removeText: { color: '#ef4444', fontSize: 18, fontWeight: '700' },

  // Totals bar
  totalsBar: {
    backgroundColor: '#eef2ff', borderRadius: 10, padding: 12, marginTop: 12,
    borderWidth: 1, borderColor: '#c7d2fe',
  },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 2 },
  totalLabel: { fontSize: 14, fontWeight: '600', color: '#4338ca' },
  totalValue: { fontSize: 14, fontWeight: '700', color: '#4338ca' },

  placeOrderBtn: {
    backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 8,
  },
  disabledBtn: { opacity: 0.5 },
  placeOrderText: { color: '#fff', fontSize: 17, fontWeight: '600' },

  // Order Summary Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center' },
  summaryScroll: { flex: 1 },
  summaryContent: { padding: 24, justifyContent: 'center', flexGrow: 1 },
  cartItemBundle: { fontSize: 11, marginTop: 2, fontStyle: 'italic' },
  kindFilterRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  kindChip: {
    paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1,
  },
  kindChipText: { fontSize: 12, fontWeight: '600' },
  productOptionDisabled: { opacity: 0.45 },
  productOptionSaving: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  productOptionBundle: { fontSize: 11, marginTop: 2, fontStyle: 'italic' },

  remarksInput: {
    borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 15, minHeight: 76,
  },
  remarksCount: { fontSize: 11, textAlign: 'right', marginTop: 4 },
  summaryRemarks: {
    fontSize: 14, fontStyle: 'italic', marginTop: 4, lineHeight: 20,
  },

  summaryCard: {
    backgroundColor: '#fff', borderRadius: 20, padding: 24, alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 12, elevation: 8,
  },
  summaryEmoji: { fontSize: 48, marginBottom: 8 },
  summaryTitle: { fontSize: 22, fontWeight: '700', color: '#166534', marginBottom: 20 },
  summaryDetails: { width: '100%', marginBottom: 16 },
  detailRow: {
    flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: '#f1f5f9',
  },
  detailLabel: { fontSize: 13, color: '#64748b', fontWeight: '500' },
  detailValue: { fontSize: 13, color: '#0f172a', fontWeight: '600', maxWidth: '55%', textAlign: 'right' },

  billHeading: { fontSize: 16, fontWeight: '700', color: '#0f172a', alignSelf: 'flex-start', marginBottom: 8 },
  billRow: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 6,
    borderBottomWidth: 1, borderBottomColor: '#f1f5f9', width: '100%',
  },
  billItemName: { flex: 1, fontSize: 14, color: '#334155' },
  billQty: { fontSize: 14, color: '#64748b', marginRight: 12 },
  billPrice: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
  billTotal: {
    flexDirection: 'row', justifyContent: 'space-between', width: '100%',
    paddingVertical: 10, marginTop: 4, borderTopWidth: 2, borderTopColor: '#e2e8f0',
  },
  billTotalLabel: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  billTotalValue: { fontSize: 16, fontWeight: '800', color: '#6366f1' },

  doneBtn: {
    backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 60,
    alignItems: 'center', marginTop: 16,
  },
  doneBtnText: { color: '#fff', fontSize: 16, fontWeight: '600' },

  // Product selection modal
  modalOverlayBottom: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  modalClose: { fontSize: 22, color: '#94a3b8', padding: 4 },
  modalCenter: { padding: 60, alignItems: 'center' },
  modalSearchRow: { flexDirection: 'row', alignItems: 'center', padding: 16, paddingBottom: 8, gap: 10 },
  modalSearchInput: { flex: 1, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14 },
  modalQtyCol: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  qtyLabel: { fontSize: 14, color: '#475569', fontWeight: '500' },
  qtySelectorInput: { width: 60, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, textAlign: 'center', fontSize: 15 },
  productList: { paddingHorizontal: 16 },
  productOption: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#f1f5f9', borderRadius: 8, marginBottom: 4 },
  productOptionInfo: { flex: 1 },
  productOptionName: { fontSize: 15, fontWeight: '500', color: '#0f172a' },
  productOptionDetail: { fontSize: 13, color: '#64748b', marginTop: 2 },
  productOptionAdd: { fontSize: 22, color: '#6366f1', fontWeight: '600', paddingLeft: 12 },
  pickerSectionHeader: {
    fontSize: 12, fontWeight: '700', textTransform: 'uppercase',
    letterSpacing: 0.6, paddingVertical: 6, paddingHorizontal: 12,
  },
  modalEmptyText: { textAlign: 'center', color: '#94a3b8', paddingVertical: 40 },
});
