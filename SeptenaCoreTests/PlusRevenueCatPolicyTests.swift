import Foundation
import Testing

@Suite struct PlusRevenueCatPolicyTests {
  private let validKey = "appl_OdwUHMYYOcwrFOeNMsTEovJaqiP"
  private let userID = "u_01JABC1234567890"
  private let tokenA = UUID(uuidString: "11111111-1111-4111-8111-111111111111")!
  private let tokenB = UUID(uuidString: "22222222-2222-4222-8222-222222222222")!
  private let productIDs = [
    "com.septena.tasks.sync.annual",
    "com.septena.tasks.sync.monthly",
    "com.septena.tasks.sync.pro.annual",
    "com.septena.tasks.sync.pro.monthly",
    "com.septena.tasks.sync.plus.once",
  ]

  @Test func shouldConfigureRequiresSignedInStoreBuildAndExpandedKey() {
    #expect(PlusRevenueCatPolicy.shouldConfigure(
      apiKey: validKey,
      userID: userID,
      isDirectDownload: false,
      isLocalStoreKitTest: false
    ))

    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: validKey,
      userID: nil,
      isDirectDownload: false,
      isLocalStoreKitTest: false
    ))
    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: validKey,
      userID: "   ",
      isDirectDownload: false,
      isLocalStoreKitTest: false
    ))
    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: "$(REVENUECAT_APPLE_API_KEY)",
      userID: userID,
      isDirectDownload: false,
      isLocalStoreKitTest: false
    ))
    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: "",
      userID: userID,
      isDirectDownload: false,
      isLocalStoreKitTest: false
    ))
    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: validKey,
      userID: userID,
      isDirectDownload: true,
      isLocalStoreKitTest: false
    ))
    #expect(!PlusRevenueCatPolicy.shouldConfigure(
      apiKey: validKey,
      userID: userID,
      isDirectDownload: false,
      isLocalStoreKitTest: true
    ))
  }

  @Test func shouldForwardTransactionBlocksForeignAccountAndUnknownProduct() {
    #expect(PlusRevenueCatPolicy.shouldForwardTransaction(
      productID: "com.septena.tasks.sync.pro.annual",
      plusProductIDs: productIDs,
      transactionAccountToken: tokenA,
      currentAccountToken: tokenA
    ))
    #expect(!PlusRevenueCatPolicy.shouldForwardTransaction(
      productID: "com.septena.tasks.sync.pro.annual",
      plusProductIDs: productIDs,
      transactionAccountToken: tokenA,
      currentAccountToken: tokenB
    ))
    #expect(!PlusRevenueCatPolicy.shouldForwardTransaction(
      productID: "com.septena.other.product",
      plusProductIDs: productIDs,
      transactionAccountToken: tokenA,
      currentAccountToken: tokenA
    ))
  }

  @Test func shouldFallbackToServerSyncOnlyOnTransientAppleErrorsWhenRecorded() {
    #expect(PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: nil, revenueCatRecorded: true))
    #expect(PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 500, revenueCatRecorded: true))
    #expect(!PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 200, revenueCatRecorded: true))
    #expect(!PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 400, revenueCatRecorded: true))
    #expect(!PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 403, revenueCatRecorded: true))
    #expect(!PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 422, revenueCatRecorded: true))
    #expect(!PlusRevenueCatPolicy.shouldFallbackToServerSync(appleStatus: 500, revenueCatRecorded: false))
  }

  @Test func canonicalPricesMatchAppStoreConnectGrid() {
    #expect(RegistryPlans.prices.first?.amountMinor == 4900)
    #expect(!RegistryPlans.proOnSale && !RegistryPlans.passOnSale)
    #expect(RegistryPlans.proPrices.first?.amountMinor == 13999)
    #expect(RegistryPlans.pass.amountMinor == 9900)
    #expect(RegistryPlans.checkoutOpen == false)
  }
}
