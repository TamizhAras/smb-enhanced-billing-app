using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace SmbPos
{
    public sealed class PosCustomer
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public override string ToString() { return Name; }
    }

    public sealed class PosSettings
    {
        public int DiscountLimit { get; set; }
        public bool PartialPayments { get; set; }
        public string UpiId { get; set; }
    }

    public sealed class PosItem
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public string Kind { get; set; }
        public string Label { get; set; }
        public string Unit { get; set; }
        public string Barcode { get; set; }
        public string Category { get; set; }
        public int PriceMinor { get; set; }
        public decimal Stock { get; set; }
        public string Quote { get; set; }
    }

    public sealed class PosSnapshot
    {
        public string OrganizationName { get; set; }
        public string BranchName { get; set; }
        public string BusinessType { get; set; }
        public string RegisterId { get; set; }
        public string RegisterName { get; set; }
        public string OperatorName { get; set; }
        public string OperatorRole { get; set; }
        public string SupervisorName { get; set; }
        public string Policy { get; set; }
        public string UpiQr { get; set; }
        public PosSettings Settings { get; set; }
        public PosItem[] Items { get; set; }
        public PosCustomer[] Customers { get; set; }

        public Product[] Products()
        {
            return Items.Select(item => new Product {
                ItemId = item.Id, Quote = item.Quote, Sku = item.Barcode,
                Name = string.IsNullOrEmpty(item.Label) ? item.Name : item.Name + " · " + item.Label,
                Category = !string.IsNullOrWhiteSpace(item.Category) ? item.Category :
                    item.Kind == "service" ? "Services" : item.Kind == "measured" ? "Measured items" : "Products",
                Shop = BranchName, Unit = item.Unit, Price = item.PriceMinor / 100m,
                Measured = item.Kind == "measured", Stock = item.Kind == "service" ? (decimal?)null : item.Stock
            }).ToArray();
        }
    }

    internal static class SnapshotValidator
    {
        public static void Validate(PosSnapshot snapshot, string expectedRegisterId = null)
        {
            if (snapshot == null) throw new InvalidDataException("The register snapshot was empty.");
            if (string.IsNullOrWhiteSpace(snapshot.RegisterId)) throw new InvalidDataException("The register snapshot has no register identity.");
            if (!string.IsNullOrEmpty(expectedRegisterId) && !string.Equals(snapshot.RegisterId, expectedRegisterId, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("The register snapshot belongs to a different register.");
            if (string.IsNullOrWhiteSpace(snapshot.Policy)) throw new InvalidDataException("The register snapshot has no signed pricing policy.");
            if (snapshot.Settings == null || snapshot.Settings.DiscountLimit < 0 || snapshot.Settings.DiscountLimit > 100)
                throw new InvalidDataException("The register snapshot has invalid checkout settings.");
            if (snapshot.Items == null) throw new InvalidDataException("The register snapshot has no catalog.");
            if (snapshot.Customers == null) throw new InvalidDataException("The register snapshot has no customer list.");

            var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in snapshot.Items)
            {
                if (item == null || string.IsNullOrWhiteSpace(item.Id) || string.IsNullOrWhiteSpace(item.Quote))
                    throw new InvalidDataException("The register snapshot contains an unsigned catalog item.");
                if (!ids.Add(item.Id)) throw new InvalidDataException("The register snapshot contains duplicate catalog items.");
                if (item.PriceMinor < 0) throw new InvalidDataException("The register snapshot contains a negative price.");
                if (item.Kind != "counted" && item.Kind != "measured" && item.Kind != "service")
                    throw new InvalidDataException("The register snapshot contains an unknown item type.");
                if (item.Kind != "service" && item.Stock < 0) throw new InvalidDataException("The register snapshot contains negative stock.");
            }
        }
    }

    public sealed class CashMovement
    {
        public int AmountMinor { get; set; }
        public string Reason { get; set; }
        public string Created { get; set; }
    }

    public sealed class PosShift
    {
        public string Id { get; set; }
        public string Opened { get; set; }
        public string Closed { get; set; }
        public int OpeningMinor { get; set; }
        public int CountedMinor { get; set; }
        public int CashSalesMinor { get; set; }
        public int CashRefundsMinor { get; set; }
        public int UpiSalesMinor { get; set; }
        public int CashAdjustmentsMinor { get { return Movements.Sum(entry => entry.AmountMinor); } }
        public List<CashMovement> Movements { get; set; }
        public string Reason { get; set; }
        public bool Synced { get; set; }
    }

    public sealed class TillReturn
    {
        public string Id { get; set; }
        public string SaleId { get; set; }
        public string ReceiptNumber { get; set; }
        public string ItemId { get; set; }
        public long QuantityMilli { get; set; }
        public bool Sellable { get; set; }
        public int CashMinor { get; set; }
        public string Reason { get; set; }
        public string Created { get; set; }
        public string ShiftId { get; set; }
        public bool Synced { get; set; }
        public bool IsRequest { get { return string.IsNullOrEmpty(SaleId); } }
    }

    public sealed class TillStockReport
    {
        public string Id { get; set; }
        public string ItemId { get; set; }
        public long? ObservedQuantityMilli { get; set; }
        public string Reason { get; set; }
        public string Created { get; set; }
        public bool Synced { get; set; }
    }

    public sealed class RegisterState
    {
        public string Api { get; set; }
        public string Token { get; set; }
        public string PinSalt { get; set; }
        public string PinHash { get; set; }
        public string SupervisorPinSalt { get; set; }
        public string SupervisorPinHash { get; set; }
        public PosSnapshot Snapshot { get; set; }
        public List<string> AppliedSaleIds { get; set; }
        public List<string> AttemptedSaleIds { get; set; }
        public List<TillReturn> Returns { get; set; }
        public List<TillStockReport> StockReports { get; set; }
        public PosShift OpenShift { get; set; }
        public List<PosShift> ClosedShifts { get; set; }
        public bool Revoked { get; set; }
        public bool SyncPaused { get; set; }

        public bool OwnApproval { get { return Snapshot.OperatorRole == "owner" || Snapshot.OperatorRole == "manager"; } }
        public bool CanOverride { get { return OwnApproval ||
            (!string.IsNullOrEmpty(Snapshot.SupervisorName) && !string.IsNullOrEmpty(SupervisorPinHash)); } }

        public bool CheckPin(string pin, bool supervisor = false)
        {
            string hash = supervisor ? SupervisorPinHash : PinHash;
            string salt = supervisor ? SupervisorPinSalt : PinSalt;
            if (string.IsNullOrEmpty(hash) || string.IsNullOrEmpty(salt)) return false;
            try
            {
                byte[] expected = Convert.FromBase64String(hash);
                byte[] actual = Derive(pin ?? string.Empty, Convert.FromBase64String(salt));
                if (expected.Length != actual.Length || expected.Length != 32) return false;
                int difference = 0;
                for (int i = 0; i < expected.Length; i++) difference |= expected[i] ^ actual[i];
                return difference == 0;
            }
            catch (FormatException) { return false; }
            catch (ArgumentException) { return false; }
            catch (CryptographicException) { return false; }
        }

        public void SetPin(string pin, bool supervisor = false)
        {
            var salt = new byte[16];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(salt);
            string saltText = Convert.ToBase64String(salt);
            string hashText = Convert.ToBase64String(Derive(pin, salt));
            if (supervisor) { SupervisorPinSalt = saltText; SupervisorPinHash = hashText; }
            else { PinSalt = saltText; PinHash = hashText; }
        }

        private static byte[] Derive(string pin, byte[] salt)
        {
            using (var derive = new Rfc2898DeriveBytes(pin, salt, 180000)) return derive.GetBytes(32);
        }
    }

    internal sealed class RegisterStore
    {
        private readonly string root;
        private readonly string path;

        public RegisterStore(string root)
        {
            this.root = root;
            Directory.CreateDirectory(root);
            path = Path.Combine(root, "register.dat");
        }

        public RegisterState Load()
        {
            if (!File.Exists(path)) return null;
            try
            {
                var data = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
                var state = RegisterApi.Json().Deserialize<RegisterState>(Encoding.UTF8.GetString(data));
                if (state == null || state.Snapshot == null || state.AppliedSaleIds == null ||
                    string.IsNullOrWhiteSpace(state.Api) || string.IsNullOrWhiteSpace(state.Token))
                    throw new InvalidDataException("The cached register state is incomplete.");
                if (state.AttemptedSaleIds == null) state.AttemptedSaleIds = state.AppliedSaleIds.ToList();
                if (state.Returns == null) state.Returns = new List<TillReturn>();
                if (state.StockReports == null) state.StockReports = new List<TillStockReport>();
                if (state.ClosedShifts == null) state.ClosedShifts = new List<PosShift>();
                return state;
            }
            catch (CryptographicException) { return QuarantineCorruptState(); }
            catch (FormatException) { return QuarantineCorruptState(); }
            catch (ArgumentException) { return QuarantineCorruptState(); }
            catch (InvalidDataException) { return QuarantineCorruptState(); }
            catch (InvalidOperationException) { return QuarantineCorruptState(); }
        }

        private RegisterState QuarantineCorruptState()
        {
            string quarantined = path + ".corrupt-" + Guid.NewGuid().ToString("N");
            try { File.Move(path, quarantined); }
            catch { /* Keep startup safe even when the directory itself is unavailable. */ }
            return null;
        }

        public void Save(RegisterState state)
        {
            var data = Encoding.UTF8.GetBytes(RegisterApi.Json().Serialize(state));
            byte[] protectedData = ProtectedData.Protect(data, null, DataProtectionScope.CurrentUser);
            string pending = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var file = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    file.Write(protectedData, 0, protectedData.Length);
                    file.Flush(true);
                }
                if (File.Exists(path)) File.Replace(pending, path, null);
                else File.Move(pending, path);
            }
            finally
            {
                if (File.Exists(pending)) File.Delete(pending);
            }
        }

        public ReceiptStore Receipts(RegisterState state)
        {
            return new ReceiptStore(Path.Combine(root, "Register receipts", Guid.Parse(state.Snapshot.RegisterId).ToString("D")));
        }
    }

    public sealed class PosAccount { public string Id { get; set; } public string TenantId { get; set; } public string BranchId { get; set; } public string Role { get; set; } }
    public sealed class PosLogin { public string Token { get; set; } public PosAccount User { get; set; } }
    public sealed class PosBranch { public string Id { get; set; } public string Name { get; set; } public override string ToString() { return Name; } }
    public sealed class PosOperator { public string Id { get; set; } public string Name { get; set; } public string Role { get; set; } public override string ToString() { return Name + " (" + Role + ")"; } }
    public sealed class PosPair { public string Id { get; set; } public string Token { get; set; } }
    public sealed class PosApiError : Exception
    {
        public HttpStatusCode Status { get; private set; }
        public PosApiError(HttpStatusCode status, string message) : base(message) { Status = status; }
    }

    internal static class RegisterApi
    {
        // The POS is compiled against the .NET Framework HTTP stack. Explicitly
        // select TLS 1.2 so HTTPS connections to Render/Supabase-backed APIs do
        // not fail with the generic "An error occurred while sending the
        // request" message on machines with older framework defaults.
        static RegisterApi()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        }

        private static readonly HttpClient client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            Timeout = TimeSpan.FromSeconds(8)
        };

        public static JavaScriptSerializer Json()
        {
            return new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
        }

        public static string BaseUrl(string input)
        {
            Uri uri;
            if (!Uri.TryCreate(input.Trim(), UriKind.Absolute, out uri) || !string.IsNullOrEmpty(uri.UserInfo) ||
                !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment) ||
                (uri.Scheme != Uri.UriSchemeHttps && !(uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback)))
                throw new InvalidOperationException("Use an HTTPS API address, or HTTP for a local test server.");
            return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        }

        public static async Task<T> Request<T>(string api, string endpoint, string token = null, object body = null)
        {
            using (var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, BaseUrl(api) + endpoint))
            {
                if (!string.IsNullOrEmpty(token)) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                if (body != null) request.Content = new StringContent(Json().Serialize(body), Encoding.UTF8, "application/json");
                using (var response = await client.SendAsync(request))
                {
                    var json = await response.Content.ReadAsStringAsync();
                    if (!response.IsSuccessStatusCode)
                    {
                        string error = "The server returned " + (int)response.StatusCode + ".";
                        try {
                            var parsed = Json().Deserialize<Dictionary<string, string>>(json);
                            if (parsed != null && parsed.ContainsKey("error")) error = parsed["error"];
                        }
                        catch (ArgumentException) { }
                        catch (InvalidOperationException) { }
                        throw new PosApiError(response.StatusCode, error);
                    }
                    return Json().Deserialize<T>(json);
                }
            }
        }

        public static Task<PosSnapshot> Snapshot(RegisterState state)
        {
            return Request<PosSnapshot>(state.Api, "/pos/register/snapshot", state.Token);
        }

        public static Task<object> Upload(RegisterState state, Receipt receipt, TillReturn[] returns)
        {
            return Request<object>(state.Api, "/pos/register/sales", state.Token, new {
                id = receipt.SaleId, number = receipt.Number, created = receipt.CreatedIso, policy = receipt.Policy,
                shiftId = receipt.ShiftId, customerId = receipt.CustomerId, cashMinor = ToMinor(receipt.Cash),
                upiMinor = ToMinor(receipt.Upi), discountPercent = receipt.DiscountPercent, discountReason = receipt.DiscountReason,
                lines = receipt.Lines.Select(line => new { itemId = line.ItemId, quote = line.Quote,
                    quantityMilli = decimal.ToInt64(line.Quantity * 1000m), overrideReason = line.OverrideReason }).ToArray(),
                refunds = returns.Select(entry => new { id = entry.Id, receiptNumber = entry.ReceiptNumber, itemId = entry.ItemId,
                    quantityMilli = entry.QuantityMilli, sellable = entry.Sellable, cashMinor = entry.CashMinor,
                    reason = entry.Reason, created = entry.Created, shiftId = entry.ShiftId }).ToArray()
            });
        }

        public static Task<object> UploadReturnRequest(RegisterState state, TillReturn entry)
        {
            return Request<object>(state.Api, "/pos/register/return-requests", state.Token,
                new { id = entry.Id, receiptNumber = entry.ReceiptNumber, reason = entry.Reason });
        }

        public static Task<object> UploadStockReport(RegisterState state, TillStockReport entry)
        {
            return Request<object>(state.Api, "/pos/register/stock-reports", state.Token,
                new { id = entry.Id, itemId = entry.ItemId, observedQuantityMilli = entry.ObservedQuantityMilli, reason = entry.Reason });
        }

        public static Task<object> UploadShift(RegisterState state, PosShift shift)
        {
            return Request<object>(state.Api, "/pos/register/shifts", state.Token, new {
                id = shift.Id, opened = shift.Opened, closed = shift.Closed, openingMinor = shift.OpeningMinor,
                countedMinor = shift.CountedMinor, cashSalesMinor = shift.CashSalesMinor, cashRefundsMinor = shift.CashRefundsMinor, upiSalesMinor = shift.UpiSalesMinor,
                cashAdjustmentsMinor = shift.CashAdjustmentsMinor, reason = shift.Reason,
                movements = shift.Movements.Select(entry => new { amountMinor = entry.AmountMinor, reason = entry.Reason, created = entry.Created })
            });
        }

        public static int ToMinor(decimal value) { return checked(decimal.ToInt32(value * 100m)); }
    }
}
