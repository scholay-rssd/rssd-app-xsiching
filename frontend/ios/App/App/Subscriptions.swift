import Capacitor
import StoreKit
import UIKit

/// 应用内的自动续期订阅（StoreKit 2）。
///
/// 这里只和 App Store 打交道：列出商品、发起购买、读出现有的订阅、恢复购买、打开系统的订阅管理页。
/// 谁是会员不由它决定：每笔交易都以苹果签名的原文（JWS）交给页面，页面再交给本站，由服务端验证后记到账号上
/// （见 src/app/subscription.js）。所以这里拿到交易就可以结束它，没交上去的下次启动还能从现有的订阅里读到。
@objc(SubscriptionsPlugin)
public class SubscriptionsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SubscriptionsPlugin"
    public let jsName = "Subscriptions"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "products", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "entitlements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manage", returnType: CAPPluginReturnPromise)
    ]

    private var updates: Task<Void, Never>?

    override public func load() {
        // 续订、在别的设备上买的、家长批准后才成的购买，都从这里来
        updates = Task.detached { [weak self] in
            for await result in Transaction.updates {
                guard case .verified(let transaction) = result else { continue }
                self?.notifyListeners("transaction", data: [
                    "transaction": result.jwsRepresentation,
                    "productId": transaction.productID
                ])
                await transaction.finish()
            }
        }
    }

    deinit {
        updates?.cancel()
    }

    private static func unitName(_ unit: Product.SubscriptionPeriod.Unit) -> String {
        switch unit {
        case .day: return "day"
        case .week: return "week"
        case .month: return "month"
        case .year: return "year"
        @unknown default: return "unknown"
        }
    }

    private static func describe(_ product: Product) -> [String: Any] {
        var item: [String: Any] = [
            "id": product.id,
            "name": product.displayName,
            "description": product.description,
            "price": product.displayPrice
        ]
        if let subscription = product.subscription {
            item["period"] = [
                "unit": unitName(subscription.subscriptionPeriod.unit),
                "count": subscription.subscriptionPeriod.value
            ]
            if let offer = subscription.introductoryOffer {
                item["intro"] = [
                    "price": offer.displayPrice,
                    "free": offer.paymentMode == .freeTrial,
                    "unit": unitName(offer.period.unit),
                    "count": offer.period.value * offer.periodCount
                ]
            }
        }
        return item
    }

    @objc func products(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", String.self) ?? []
        Task {
            do {
                let found = try await Product.products(for: ids).filter { $0.type == .autoRenewable }
                call.resolve(["products": found.map(Self.describe)])
            } catch {
                call.reject("商品暂时取不到", "store_unavailable", error)
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else {
            call.reject("缺少商品", "invalid_request")
            return
        }
        var options: Set<Product.PurchaseOption> = []
        // 本站给这个账号的标识：苹果把它写进交易里，服务端据此知道这笔订阅是谁的
        if let token = call.getString("appAccountToken") {
            guard let uuid = UUID(uuidString: token) else {
                call.reject("账号标识不对", "invalid_request")
                return
            }
            options.insert(.appAccountToken(uuid))
        }
        Task {
            do {
                guard let product = try await Product.products(for: [id]).first else {
                    call.reject("没有这个商品", "store_product_unknown")
                    return
                }
                switch try await product.purchase(options: options) {
                case .success(let result):
                    guard case .verified(let transaction) = result else {
                        call.reject("这笔购买没有通过验证", "store_unverified")
                        return
                    }
                    await transaction.finish()
                    call.resolve(["status": "purchased", "transaction": result.jwsRepresentation, "productId": transaction.productID])
                case .pending:
                    call.resolve(["status": "pending"])
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                @unknown default:
                    call.resolve(["status": "cancelled"])
                }
            } catch {
                call.reject("购买没有完成", "store_purchase_failed", error)
            }
        }
    }

    private static func current() async -> [[String: Any]] {
        var held: [[String: Any]] = []
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result, transaction.productType == .autoRenewable else { continue }
            held.append(["transaction": result.jwsRepresentation, "productId": transaction.productID])
        }
        return held
    }

    @objc func entitlements(_ call: CAPPluginCall) {
        Task {
            call.resolve(["transactions": await Self.current()])
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                call.resolve(["transactions": await Self.current()])
            } catch {
                call.reject("没有恢复成功", "store_restore_failed", error)
            }
        }
    }

    @objc func manage(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = self.bridge?.viewController?.view.window?.windowScene else {
                call.reject("打不开订阅管理", "store_unavailable")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch {
                call.reject("打不开订阅管理", "store_unavailable", error)
            }
        }
    }
}

/// 应用自己写的插件不经过 Capacitor 的包清单，要在这里登记。
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SubscriptionsPlugin())
    }
}
