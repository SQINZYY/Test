using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Halcyon
{
    /// <summary>One browser tab. The WebView2 controller is created when the tab is first shown (restored tabs load lazily).</summary>
    internal sealed class BrowserTab
    {
        public CoreWebView2Controller Controller;
        public CoreWebView2 Core;
        public bool IsPrivate;
        public string Url = "";
        public string Title = "";
        public Image Favicon;
        public bool Loading;
        public int Blocked;
        public string TopNavigation;
        public string PendingUrl;
        public BrowserTab Opener;

        public string DisplayTitle =>
            Web.IsStart(Url) || Url.Length == 0 ? (IsPrivate ? "Private tab" : "New tab") : (Title.Length > 0 ? Title : Web.Display(Url));

        public string TooltipText => DisplayTitle + (Web.IsStart(Url) || Url.Length == 0 ? "" : "\n" + Url);
    }

    internal sealed class MainForm : Form
    {
        private const string RuntimeDownload = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

        private readonly Store store;
        private readonly Blocklist blocklist;
        private readonly string[] startArgs;
        private readonly List<BrowserTab> tabs = new List<BrowserTab>();
        private readonly Stack<string> closedTabs = new Stack<string>();
        private CoreWebView2Environment env;
        private string webFolder;
        private BrowserTab active;

        private TableLayoutPanel layout;
        private TabStrip strip;
        private Panel toolbar;
        private IconButton backBtn, forwardBtn, reloadBtn, homeBtn, starBtn, calmBtn, menuBtn;
        private AddressBox address;
        private InfoBar breakBar;
        private FindBar findBar;
        private Panel host;
        private readonly ToolTip tips = new ToolTip();
        private bool selectAllOnClick;

        private readonly Timer breakTimer = new Timer { Interval = 30_000 };
        private readonly Timer flushTimer = new Timer { Interval = 4_000 };
        private double activeMs;
        private DateTime lastTick = DateTime.UtcNow;

        private bool fullscreen;
        private FormWindowState stateBeforeFullscreen;

        public MainForm(Store store, Blocklist blocklist, string[] args)
        {
            this.store = store;
            this.blocklist = blocklist;
            startArgs = args;
            Text = "Halcyon";
            BackColor = Theme.Bg;
            AutoScaleMode = AutoScaleMode.None;
            KeyPreview = true;
            MinimumSize = new Size(S(520), S(360));
            using (var ico = Assembly.GetExecutingAssembly().GetManifestResourceStream("halcyon.ico"))
                if (ico != null) Icon = new Icon(ico);
            RestoreWindowBounds();
            BuildUi();

            breakTimer.Tick += (a, b) => BreakTick();
            breakTimer.Start();
            flushTimer.Tick += (a, b) => store.FlushHistory();
            flushTimer.Start();
        }

        /// <summary>Scales a size in pixels at 96 DPI to the screen.</summary>
        private int S(int px) => (int)Math.Round(px * DeviceDpi / 96f);

        // =================================================================================
        // UI
        // =================================================================================

        private void BuildUi()
        {
            strip = new TabStrip(tabs, S) { Dock = DockStyle.Fill, Margin = Padding.Empty };
            strip.TabSelected += Select;
            strip.TabClosing += CloseTab;
            strip.NewTab += () => _ = NewTabAsync(StartUrl());

            toolbar = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Bar, Margin = Padding.Empty };
            backBtn = ToolButton(IconKind.Back, "Back (Alt+Left)", () => active?.Core?.GoBack());
            forwardBtn = ToolButton(IconKind.Forward, "Forward (Alt+Right)", () => active?.Core?.GoForward());
            reloadBtn = ToolButton(IconKind.Reload, "Reload (F5)", ReloadOrStop);
            homeBtn = ToolButton(IconKind.Home, "Start page (Alt+Home)", () => Navigate(StartUrl()));
            starBtn = ToolButton(IconKind.Star, "Bookmark this page (Ctrl+D)", ToggleBookmark);
            calmBtn = ToolButton(IconKind.Leaf, "Calm tools: breathe, sounds, stretch, focus", ShowCalmMenu);
            calmBtn.IconColor = Theme.Accent;
            menuBtn = ToolButton(IconKind.Menu, "Menu", ShowMainMenu);
            address = new AddressBox(S);
            address.Input.KeyDown += AddressKeyDown;
            address.Input.GotFocus += (a, b) => selectAllOnClick = true;
            address.Input.MouseUp += (a, b) =>
            {
                if (selectAllOnClick && address.Input.SelectionLength == 0) address.Input.SelectAll();
                selectAllOnClick = false;
            };
            address.Input.AutoCompleteMode = AutoCompleteMode.Suggest;
            address.Input.AutoCompleteSource = AutoCompleteSource.CustomSource;
            address.Input.Enter += (a, b) => RefreshAutoComplete();
            toolbar.Controls.AddRange(new Control[] { backBtn, forwardBtn, reloadBtn, homeBtn, address, starBtn, calmBtn, menuBtn });
            toolbar.Layout += (a, b) => LayoutToolbar();

            breakBar = new InfoBar(S) { Dock = DockStyle.Fill, Margin = Padding.Empty };
            breakBar.AddButton("Breathe", true, () => TakeBreak("breathe"));
            breakBar.AddButton("Stretch", false, () => TakeBreak("stretch"));
            breakBar.AddButton("In 10 minutes", false, SnoozeBreak);
            breakBar.Closed += SnoozeBreak;

            findBar = new FindBar(S) { Dock = DockStyle.Fill, Margin = Padding.Empty };
            findBar.Input.TextChanged += (a, b) => StartFind();
            findBar.Input.KeyDown += FindKeyDown;
            findBar.Prev.Click += (a, b) => TryNewApi(() => active?.Core?.Find.FindPrevious());
            findBar.Next.Click += (a, b) => TryNewApi(() => active?.Core?.Find.FindNext());
            findBar.CloseButton.Click += (a, b) => CloseFind();
            tips.SetToolTip(findBar.Prev, "Previous match (Shift+Enter)");
            tips.SetToolTip(findBar.Next, "Next match (Enter)");

            host = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Bg, Margin = Padding.Empty };
            host.Resize += (a, b) => ResizeActive();

            layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 5, Margin = Padding.Empty, Padding = Padding.Empty, BackColor = Theme.Bg };
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(40)));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, S(48)));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 0));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            layout.Controls.Add(strip, 0, 0);
            layout.Controls.Add(toolbar, 0, 1);
            layout.Controls.Add(breakBar, 0, 2);
            layout.Controls.Add(findBar, 0, 3);
            layout.Controls.Add(host, 0, 4);
            Controls.Add(layout);
        }

        private IconButton ToolButton(IconKind kind, string tip, Action click)
        {
            var b = new IconButton(kind);
            b.Click += (a, e) => click();
            tips.SetToolTip(b, tip);
            return b;
        }

        private void LayoutToolbar()
        {
            int h = toolbar.Height, size = S(36), y = (h - size) / 2, x = S(8);
            foreach (var b in new[] { backBtn, forwardBtn, reloadBtn, homeBtn })
            {
                b.SetBounds(x, y, size, size);
                x += size + S(2);
            }
            int right = toolbar.Width - S(8);
            foreach (var b in new[] { menuBtn, calmBtn, starBtn })
            {
                right -= size;
                b.SetBounds(right, y, size, size);
                right -= S(2);
            }
            address.SetBounds(x + S(6), (h - S(36)) / 2, Math.Max(S(80), right - x - S(12)), S(36));
        }

        private void SetRowHeight(int row, int height)
        {
            layout.RowStyles[row].Height = height;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Theme.DarkTitleBar(Handle);
        }

        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            await InitAsync();
        }

        private async Task InitAsync()
        {
            try
            {
                env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Store.Dir, "WebView2"), new CoreWebView2EnvironmentOptions());
            }
            catch (WebView2RuntimeNotFoundException)
            {
                var answer = MessageBox.Show(this,
                    "Halcyon needs the Microsoft Edge WebView2 Runtime, which is part of Windows 10 and 11 but missing on this PC.\n\nOpen the download page now?",
                    "Halcyon", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                if (answer == DialogResult.Yes) OpenExternal(RuntimeDownload);
                Close();
                return;
            }

            // The start page lives in a local folder and is served as https://halcyon.local/start.html
            webFolder = Path.Combine(Store.Dir, "web");
            Directory.CreateDirectory(webFolder);
            using (var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("start.html"))
            using (var file = File.Create(Path.Combine(webFolder, "start.html")))
                res.CopyTo(file);

            var session = store.Settings.RestoreTabs ? store.LoadSession() : null;
            if (session != null && session.Urls.Count > 0)
            {
                foreach (var u in session.Urls) await NewTabAsync(Web.IsStart(u) ? StartUrl() : u, select: false, lazy: true);
                Select(tabs[Math.Max(0, Math.Min(session.Active, tabs.Count - 1))]);
            }
            foreach (var arg in startArgs)
            {
                var url = Web.ToUrl(arg, store.Settings.Engine);
                if (url != null) await NewTabAsync(url);
            }
            if (tabs.Count == 0) await NewTabAsync(StartUrl());
        }

        private string StartUrl(string panel = null) => Web.StartUrl(store.Settings.Engine, panel);

        // =================================================================================
        // Tabs
        // =================================================================================

        private async Task<BrowserTab> NewTabAsync(string url, bool select = true, bool isPrivate = false, BrowserTab opener = null, bool lazy = false)
        {
            if (env == null) return null;
            var tab = new BrowserTab { IsPrivate = isPrivate, Opener = opener, Url = url ?? "" };
            if (url != null && !Web.IsStart(url)) tab.Title = Web.Display(url);
            int index = tabs.Count;
            if (opener != null && tabs.Contains(opener))
            {
                // keep tabs opened from the same page together, right after it
                index = tabs.IndexOf(opener) + 1;
                while (index < tabs.Count && tabs[index].Opener == opener) index++;
            }
            tabs.Insert(index, tab);
            strip.Repaint();
            if (lazy)
            {
                tab.PendingUrl = url;
                return tab;
            }
            await EnsureControllerAsync(tab);
            if (tab.Core == null) return tab;
            if (url != null) NavigateTab(tab, url);
            if (select) Select(tab);
            return tab;
        }

        private async Task EnsureControllerAsync(BrowserTab tab)
        {
            if (tab.Controller != null) return;
            var options = env.CreateCoreWebView2ControllerOptions();
            options.IsInPrivateModeEnabled = tab.IsPrivate;
            var controller = await env.CreateCoreWebView2ControllerAsync(host.Handle, options);
            if (!tabs.Contains(tab) || tab.Controller != null)
            {
                controller.Close(); // closed (or created twice) while we were waiting
                return;
            }
            tab.Controller = controller;
            tab.Core = controller.CoreWebView2;
            controller.IsVisible = false;
            controller.Bounds = host.ClientRectangle;
            controller.DefaultBackgroundColor = Theme.Bg;
            Wire(tab);
        }

        private void Wire(BrowserTab tab)
        {
            var core = tab.Core;
            var controller = tab.Controller;
            core.Settings.IsStatusBarEnabled = true;
            core.Settings.IsZoomControlEnabled = true;
            TryNewApi(() => core.Settings.IsReputationCheckingRequired = true); // SmartScreen
            core.SetVirtualHostNameToFolderMapping(Web.StartHost, webFolder, CoreWebView2HostResourceAccessKind.DenyCors);
            if (store.Settings.BlockTrackers) SetTrackerFilters(core, true);
            core.WebResourceRequested += (s, e) => OnTrackerRequest(tab, e);

            core.NavigationStarting += (s, e) =>
            {
                tab.TopNavigation = e.Uri;
                if (!e.IsRedirected) tab.Blocked = 0;
                tab.Loading = true;
                controller.DefaultBackgroundColor = Web.IsStart(e.Uri) ? Theme.Bg : Color.White;
                if (tab == active) UpdateUi();
                strip.Repaint();
            };
            core.NavigationCompleted += (s, e) =>
            {
                tab.Loading = false;
                if (tab == active) UpdateUi();
                strip.Repaint();
            };
            core.SourceChanged += (s, e) =>
            {
                tab.Url = core.Source;
                if (!tab.IsPrivate) store.Visit(core.DocumentTitle, core.Source);
                if (tab == active) UpdateUi();
            };
            core.DocumentTitleChanged += (s, e) =>
            {
                tab.Title = core.DocumentTitle ?? "";
                if (!tab.IsPrivate) store.Visit(tab.Title, core.Source);
                if (tab == active) UpdateTitle();
                strip.Invalidate();
            };
            core.HistoryChanged += (s, e) =>
            {
                if (tab == active) UpdateUi();
            };
            core.FaviconChanged += async (s, e) =>
            {
                try
                {
                    using (var stream = await core.GetFaviconAsync(CoreWebView2FaviconImageFormat.Png))
                    {
                        tab.Favicon?.Dispose();
                        tab.Favicon = stream == null || stream.Length == 0 ? null : new Bitmap(Image.FromStream(stream));
                    }
                }
                catch (Exception)
                {
                    tab.Favicon = null;
                }
                strip.Invalidate();
            };
            core.NewWindowRequested += async (s, e) =>
            {
                if (!e.IsUserInitiated)
                {
                    e.Handled = true; // popup blocker: only windows opened by a click
                    return;
                }
                var deferral = e.GetDeferral();
                try
                {
                    var t = await NewTabAsync(null, select: true, isPrivate: tab.IsPrivate, opener: tab);
                    if (t?.Core != null) e.NewWindow = t.Core;
                    e.Handled = true;
                }
                finally
                {
                    deferral.Complete();
                }
            };
            core.WindowCloseRequested += (s, e) => CloseTab(tab);
            core.ContainsFullScreenElementChanged += (s, e) => SetFullscreen(core.ContainsFullScreenElement);
            TryNewApi(() => core.Find.MatchCountChanged += (s, e) =>
            {
                if (tab == active && findBar.Visible) ShowMatchCount();
            });
            controller.AcceleratorKeyPressed += (s, e) =>
            {
                if (e.KeyEventKind != CoreWebView2KeyEventKind.KeyDown && e.KeyEventKind != CoreWebView2KeyEventKind.SystemKeyDown) return;
                if (HandleShortcut((Keys)e.VirtualKey | ModifierKeys)) e.Handled = true;
            };
        }

        private async void Select(BrowserTab tab)
        {
            if (tab == null) return;
            if (active != null && active != tab && active.Controller != null) active.Controller.IsVisible = false;
            active = tab;
            strip.Active = tab;
            CloseFind();
            UpdateUi();
            await EnsureControllerAsync(tab);
            if (active != tab || tab.Controller == null) return;
            if (tab.PendingUrl != null)
            {
                var url = tab.PendingUrl;
                tab.PendingUrl = null;
                NavigateTab(tab, url);
            }
            tab.Controller.Bounds = host.ClientRectangle;
            tab.Controller.IsVisible = WindowState != FormWindowState.Minimized;
            // A fresh tab gets the cursor in the address bar; a page (or a popup that is about to load) gets keyboard focus itself
            if (Web.IsStart(tab.Url) || (tab.Url.Length == 0 && tab.Opener == null)) FocusAddress();
            else tab.Controller.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            UpdateUi();
        }

        private void CloseTab(BrowserTab tab)
        {
            int index = tabs.IndexOf(tab);
            if (index < 0) return;
            if (!tab.IsPrivate && tab.Url.Length > 0 && !Web.IsStart(tab.Url)) closedTabs.Push(tab.Url);
            tabs.RemoveAt(index);
            foreach (var t in tabs)
                if (t.Opener == tab) t.Opener = null;
            tab.Controller?.Close();
            tab.Favicon?.Dispose();
            if (tabs.Count == 0)
            {
                Close(); // like other browsers: closing the last tab closes the window
                return;
            }
            if (tab == active)
            {
                active = null;
                Select(tab.Opener != null && tabs.Contains(tab.Opener) ? tab.Opener : tabs[Math.Min(index, tabs.Count - 1)]);
            }
            strip.Repaint();
        }

        private void CycleTabs(int step)
        {
            if (tabs.Count < 2 || active == null) return;
            int i = (tabs.IndexOf(active) + step + tabs.Count) % tabs.Count;
            Select(tabs[i]);
        }

        private void ReopenClosedTab()
        {
            if (closedTabs.Count > 0) _ = NewTabAsync(closedTabs.Pop());
        }

        private void ResizeActive()
        {
            if (active?.Controller != null) active.Controller.Bounds = host.ClientRectangle;
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (active?.Controller != null) active.Controller.IsVisible = WindowState != FormWindowState.Minimized;
        }

        protected override void OnMove(EventArgs e)
        {
            base.OnMove(e);
            foreach (var t in tabs) t.Controller?.NotifyParentWindowPositionChanged();
        }

        // =================================================================================
        // Navigation
        // =================================================================================

        private void Navigate(string url)
        {
            if (active == null || url == null) return;
            if (active.Core == null) active.PendingUrl = url;
            else NavigateTab(active, url);
        }

        private void NavigateTab(BrowserTab tab, string url)
        {
            try
            {
                tab.Core.Navigate(url);
            }
            catch (ArgumentException)
            {
                tab.Core.Navigate(Web.SearchUrl(url, store.Settings.Engine)); // not a valid URL after all: search for it
            }
        }

        private void ReloadOrStop()
        {
            if (active?.Core == null) return;
            if (active.Loading) active.Core.Stop();
            else active.Core.Reload();
        }

        private void AddressKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                var url = Web.ToUrl(address.Input.Text, store.Settings.Engine);
                if (url == null) return;
                Navigate(url);
                active?.Controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            }
            else if (e.KeyCode == Keys.Escape)
            {
                e.SuppressKeyPress = true;
                UpdateUi(force: true);
                active?.Controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            }
        }

        private void FocusAddress()
        {
            address.Input.Focus();
            address.Input.SelectAll();
            selectAllOnClick = false;
        }

        private void RefreshAutoComplete()
        {
            var source = new AutoCompleteStringCollection();
            var urls = store.Bookmarks.Select(b => b.Url).Concat(store.History.Select(h => h.Url)).Distinct().Take(1500).ToArray();
            source.AddRange(urls);
            address.Input.AutoCompleteCustomSource = source;
        }

        private void UpdateUi(bool force = false)
        {
            if (active == null) return;
            bool start = Web.IsStart(active.Url) || active.Url.Length == 0;
            if (force || !address.Input.Focused) address.Input.Text = start ? "" : active.Url;
            address.IsStart = start;
            address.IsPrivate = active.IsPrivate;
            address.Blocked = store.Settings.BlockTrackers ? active.Blocked : 0;
            address.PerformLayout();
            address.Invalidate();
            backBtn.Enabled = active.Core?.CanGoBack ?? false;
            forwardBtn.Enabled = active.Core?.CanGoForward ?? false;
            reloadBtn.Kind = active.Loading ? IconKind.Stop : IconKind.Reload;
            tips.SetToolTip(reloadBtn, active.Loading ? "Stop (Esc)" : "Reload (F5)");
            starBtn.Enabled = !start;
            starBtn.Kind = !start && store.IsBookmarked(active.Url) ? IconKind.StarOn : IconKind.Star;
            starBtn.IconColor = starBtn.Kind == IconKind.StarOn ? Theme.Accent : Theme.Text;
            string blockedTip = address.Blocked > 0 ? $"Halcyon blocked {address.Blocked} tracker request(s) on this page" : "";
            tips.SetToolTip(address, blockedTip);
            UpdateTitle();
            strip.Repaint();
        }

        private void UpdateTitle()
        {
            if (active == null) return;
            Text = active.DisplayTitle + (active.IsPrivate ? " (private)" : "") + " – Halcyon";
        }

        // =================================================================================
        // Tracker blocking
        // =================================================================================

        private void SetTrackerFilters(CoreWebView2 core, bool on)
        {
            foreach (var domain in blocklist.Domains)
            {
                foreach (var pattern in new[] { "*://" + domain + "/*", "*://*." + domain + "/*" })
                {
                    if (on) core.AddWebResourceRequestedFilter(pattern, CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                    else core.RemoveWebResourceRequestedFilter(pattern, CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                }
            }
        }

        private void OnTrackerRequest(BrowserTab tab, CoreWebView2WebResourceRequestedEventArgs e)
        {
            if (!store.Settings.BlockTrackers) return;
            var uri = e.Request.Uri;
            // Opening such a site yourself (typing it, clicking a link) still works; only requests inside pages are blocked
            if (e.ResourceContext == CoreWebView2WebResourceContext.Document && uri == tab.TopNavigation) return;
            if (!blocklist.IsBlocked(Web.Host(uri))) return;
            e.Response = env.CreateWebResourceResponse(null, 403, "Blocked by Halcyon", "");
            tab.Blocked++;
            if (tab == active)
            {
                address.Blocked = tab.Blocked;
                address.PerformLayout();
                address.Invalidate();
            }
        }

        // =================================================================================
        // Keyboard
        // =================================================================================

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (HandleShortcut(keyData)) return true;
            return base.ProcessCmdKey(ref msg, keyData);
        }

        /// <summary>Browser shortcuts, from the window and from inside web pages (AcceleratorKeyPressed).</summary>
        private bool HandleShortcut(Keys keys)
        {
            switch (keys)
            {
                case Keys.Control | Keys.T: _ = NewTabAsync(StartUrl()); return true;
                case Keys.Control | Keys.Shift | Keys.N: _ = NewTabAsync(StartUrl(), isPrivate: true); return true;
                case Keys.Control | Keys.W:
                case Keys.Control | Keys.F4: CloseTab(active); return true;
                case Keys.Control | Keys.Shift | Keys.T: ReopenClosedTab(); return true;
                case Keys.Control | Keys.Tab:
                case Keys.Control | Keys.PageDown: CycleTabs(1); return true;
                case Keys.Control | Keys.Shift | Keys.Tab:
                case Keys.Control | Keys.PageUp: CycleTabs(-1); return true;
                case Keys.Control | Keys.L:
                case Keys.Alt | Keys.D:
                case Keys.F6: FocusAddress(); return true;
                case Keys.F5:
                case Keys.Control | Keys.R: active?.Core?.Reload(); return true;
                case Keys.Alt | Keys.Left: active?.Core?.GoBack(); return true;
                case Keys.Alt | Keys.Right: active?.Core?.GoForward(); return true;
                case Keys.Alt | Keys.Home: Navigate(StartUrl()); return true;
                case Keys.Control | Keys.D: ToggleBookmark(); return true;
                case Keys.Control | Keys.H: ShowHistory(); return true;
                case Keys.Control | Keys.J: active?.Core?.OpenDefaultDownloadDialog(); return true;
                case Keys.Control | Keys.F:
                case Keys.F3: OpenFind(); return true;
                case Keys.F11: SetFullscreen(!fullscreen); return true;
                case Keys.Escape when findBar.Visible: CloseFind(); return true;
            }
            if ((keys & Keys.Modifiers) == Keys.Control && (keys & Keys.KeyCode) >= Keys.D1 && (keys & Keys.KeyCode) <= Keys.D9)
            {
                int n = (keys & Keys.KeyCode) - Keys.D1;
                if (tabs.Count > 0) Select(n == 8 ? tabs[tabs.Count - 1] : tabs[Math.Min(n, tabs.Count - 1)]);
                return true;
            }
            return false;
        }

        // =================================================================================
        // Find in page
        // =================================================================================

        private void OpenFind()
        {
            if (active?.Core == null || Web.IsStart(active.Url)) return;
            findBar.Visible = true;
            SetRowHeight(3, S(44));
            findBar.Input.Focus();
            findBar.Input.SelectAll();
            if (findBar.Input.Text.Length > 0) StartFind();
        }

        private void CloseFind()
        {
            if (!findBar.Visible) return;
            findBar.Visible = false;
            SetRowHeight(3, 0);
            try
            {
                active?.Core?.Find.Stop();
            }
            catch (Exception)
            {
                // the page may be gone
            }
            active?.Controller?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }

        private async void StartFind()
        {
            var core = active?.Core;
            if (core == null) return;
            var term = findBar.Input.Text;
            if (term.Length == 0)
            {
                TryNewApi(() => core.Find.Stop());
                findBar.Count = "";
                return;
            }
            var options = env.CreateFindOptions();
            options.FindTerm = term;
            options.SuppressDefaultFindDialog = true;
            options.ShouldHighlightAllMatches = true;
            try
            {
                await core.Find.StartAsync(options);
            }
            catch (Exception)
            {
                // a newer search replaced this one
            }
            ShowMatchCount();
        }

        private void ShowMatchCount()
        {
            int n = 0;
            TryNewApi(() => n = active?.Core?.Find.MatchCount ?? 0);
            findBar.Count = findBar.Input.Text.Length == 0 ? "" : n == 0 ? "No matches" : n == 1 ? "1 match" : n + " matches";
        }

        private void FindKeyDown(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                if (e.Shift) TryNewApi(() => active?.Core?.Find.FindPrevious());
                else TryNewApi(() => active?.Core?.Find.FindNext());
            }
        }

        // =================================================================================
        // Full screen
        // =================================================================================

        private void SetFullscreen(bool on)
        {
            if (on == fullscreen) return;
            fullscreen = on;
            SuspendLayout();
            if (on)
            {
                stateBeforeFullscreen = WindowState;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Maximized;
                SetRowHeight(0, 0);
                SetRowHeight(1, 0);
                SetRowHeight(2, 0);
                SetRowHeight(3, 0);
            }
            else
            {
                FormBorderStyle = FormBorderStyle.Sizable;
                WindowState = FormWindowState.Normal;
                WindowState = stateBeforeFullscreen;
                SetRowHeight(0, S(40));
                SetRowHeight(1, S(48));
                SetRowHeight(2, breakBar.Visible ? S(46) : 0);
                SetRowHeight(3, findBar.Visible ? S(44) : 0);
                if (active?.Core != null && active.Core.ContainsFullScreenElement)
                    _ = active.Core.ExecuteScriptAsync("document.fullscreenElement && document.exitFullscreen()");
            }
            ResumeLayout();
        }

        // =================================================================================
        // Menus
        // =================================================================================

        private ContextMenuStrip NewMenu()
        {
            return new ContextMenuStrip
            {
                Renderer = new Theme.MenuRenderer(),
                Font = new Font("Segoe UI", 10f),
                ShowImageMargin = true,
                ShowCheckMargin = false,
            };
        }

        private static ToolStripMenuItem Item(string text, string keys, Action click, bool enabled = true)
        {
            var item = new ToolStripMenuItem(text) { ShortcutKeyDisplayString = keys, Enabled = enabled, ForeColor = Theme.Text, Padding = new Padding(0, 3, 0, 3) };
            if (click != null) item.Click += (s, e) => click();
            return item;
        }

        private void ShowMainMenu()
        {
            var menu = NewMenu();
            menu.Items.Add(Item("New tab", "Ctrl+T", () => _ = NewTabAsync(StartUrl())));
            menu.Items.Add(Item("New private tab", "Ctrl+Shift+N", () => _ = NewTabAsync(StartUrl(), isPrivate: true)));
            menu.Items.Add(Item("Reopen closed tab", "Ctrl+Shift+T", ReopenClosedTab, closedTabs.Count > 0));
            menu.Items.Add(new ToolStripSeparator());

            var bookmarks = Item("Bookmarks", null, null);
            bool start = active == null || Web.IsStart(active.Url) || active.Url.Length == 0;
            bookmarks.DropDown = NewMenu();
            bookmarks.DropDownItems.Add(Item(!start && store.IsBookmarked(active.Url) ? "Remove this bookmark" : "Bookmark this page", "Ctrl+D", ToggleBookmark, !start));
            if (store.Bookmarks.Count > 0) bookmarks.DropDownItems.Add(new ToolStripSeparator());
            foreach (var b in store.Bookmarks.Take(40))
            {
                var url = b.Url;
                var title = string.IsNullOrEmpty(b.Title) ? Web.Display(url) : b.Title;
                var item = Item(title.Length > 60 ? title.Substring(0, 60) + "…" : title, null, () => Navigate(url));
                item.ToolTipText = url;
                bookmarks.DropDownItems.Add(item);
            }
            menu.Items.Add(bookmarks);
            menu.Items.Add(Item("History", "Ctrl+H", ShowHistory));
            menu.Items.Add(Item("Downloads", "Ctrl+J", () => active?.Core?.OpenDefaultDownloadDialog(), active?.Core != null));
            menu.Items.Add(new ToolStripSeparator());

            double zoom = active?.Controller?.ZoomFactor ?? 1;
            var zoomItem = Item($"Zoom ({Math.Round(zoom * 100)} %)", null, null, active?.Controller != null);
            zoomItem.DropDown = NewMenu();
            zoomItem.DropDownItems.Add(Item("Zoom in", "Ctrl +", () => Zoom(1.1)));
            zoomItem.DropDownItems.Add(Item("Zoom out", "Ctrl −", () => Zoom(1 / 1.1)));
            zoomItem.DropDownItems.Add(Item("Actual size", "Ctrl+0", () => Zoom(0)));
            menu.Items.Add(zoomItem);
            menu.Items.Add(Item("Find in page…", "Ctrl+F", OpenFind, !start && active?.Core != null));
            menu.Items.Add(Item("Print…", "Ctrl+P", () => active?.Core?.ShowPrintUI(), !start && active?.Core != null));
            menu.Items.Add(Item(fullscreen ? "Exit full screen" : "Full screen", "F11", () => SetFullscreen(!fullscreen)));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(Item("Settings", null, ShowSettings));
            menu.Items.Add(Item("About Halcyon", null, ShowAbout));
            menu.Items.Add(Item("Exit", "Alt+F4", Close));
            menu.Closed += (s, e) => BeginInvoke((Action)menu.Dispose);
            menu.Show(menuBtn, new Point(menuBtn.Width - menu.PreferredSize.Width, menuBtn.Height));
        }

        private void ShowCalmMenu()
        {
            var menu = NewMenu();
            menu.Items.Add(Item("Breathe", "guided, 1–5 min", () => OpenCalm("breathe")));
            menu.Items.Add(Item("Focus sounds", "rain, waves, beats", () => OpenCalm("sounds")));
            menu.Items.Add(Item("Stretch break", "2 min", () => OpenCalm("stretch")));
            menu.Items.Add(Item("Focus timer", "25 / 5", () => OpenCalm("focus")));
            menu.Closed += (s, e) => BeginInvoke((Action)menu.Dispose);
            menu.Show(calmBtn, new Point(calmBtn.Width - menu.PreferredSize.Width, calmBtn.Height));
        }

        /// <summary>Opens one of the start page's calm tools: in this tab if it is the start page, otherwise in a new tab.</summary>
        private void OpenCalm(string panel)
        {
            var url = StartUrl(panel);
            if (active != null && !active.IsPrivate && (Web.IsStart(active.Url) || active.Url.Length == 0)) Navigate(url);
            else _ = NewTabAsync(url, opener: active);
        }

        private void Zoom(double factor)
        {
            if (active?.Controller == null) return;
            active.Controller.ZoomFactor = factor == 0 ? 1 : Math.Max(0.25, Math.Min(5, active.Controller.ZoomFactor * factor));
        }

        private void ToggleBookmark()
        {
            if (active == null || Web.IsStart(active.Url) || active.Url.Length == 0) return;
            if (store.IsBookmarked(active.Url)) store.RemoveBookmark(active.Url);
            else store.AddBookmark(active.DisplayTitle, active.Url);
            UpdateUi();
        }

        private void ShowHistory()
        {
            using (var dlg = new HistoryForm(store, S))
            {
                if (dlg.ShowDialog(this) == DialogResult.OK && dlg.SelectedUrl != null)
                {
                    if (dlg.OpenInNewTab) _ = NewTabAsync(dlg.SelectedUrl);
                    else Navigate(dlg.SelectedUrl);
                }
            }
        }

        private void ShowSettings()
        {
            using (var dlg = new SettingsForm(store.Settings, blocklist.Count, S))
            {
                dlg.ClearData += ClearBrowsingDataAsync;
                if (dlg.ShowDialog(this) != DialogResult.OK) return;
                bool blockingChanged = dlg.BlockTrackers != store.Settings.BlockTrackers;
                bool engineChanged = dlg.Engine != store.Settings.Engine;
                store.Settings.Engine = dlg.Engine;
                store.Settings.BreakMinutes = dlg.BreakMinutes;
                store.Settings.BlockTrackers = dlg.BlockTrackers;
                store.Settings.RestoreTabs = dlg.RestoreTabs;
                store.SaveSettings();
                foreach (var t in tabs.Where(t => t.Core != null))
                {
                    if (blockingChanged) SetTrackerFilters(t.Core, store.Settings.BlockTrackers);
                    if (engineChanged && Web.IsStart(t.Url)) t.Core.Navigate(StartUrl()); // the start page shows the engine
                }
                UpdateUi();
            }
        }

        private async Task ClearBrowsingDataAsync()
        {
            // The profile is shared by all normal tabs: a short-lived hidden WebView is enough to reach it
            var controller = await env.CreateCoreWebView2ControllerAsync(host.Handle);
            try
            {
                controller.IsVisible = false;
                await controller.CoreWebView2.Profile.ClearBrowsingDataAsync();
            }
            finally
            {
                controller.Close();
            }
            store.ClearHistory();
            closedTabs.Clear();
        }

        private void ShowAbout()
        {
            MessageBox.Show(this,
                "Halcyon 1.0 – a calm web browser (C# version)\n\n" +
                "Tabs, private tabs, bookmarks, history, tracker blocking and a calm corner with breathing, " +
                "focus sounds, stretch breaks and a focus timer.\n\n" +
                $"Web engine: Microsoft Edge WebView2 {env?.BrowserVersionString}\n" +
                $"Your data: {Store.Dir}",
                "About Halcyon", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        /// <summary>Find and SmartScreen need a recent WebView2 Runtime (it updates itself); on an old one they are simply skipped.</summary>
        private static void TryNewApi(Action action)
        {
            try
            {
                action();
            }
            catch (NotImplementedException)
            {
            }
            catch (InvalidCastException)
            {
            }
            catch (COMException)
            {
            }
        }

        private static void OpenExternal(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception)
            {
                // no default browser registered
            }
        }

        // =================================================================================
        // Break reminder
        // =================================================================================

        [StructLayout(LayoutKind.Sequential)]
        private struct LastInputInfo
        {
            public uint Size;
            public uint Time;
        }

        [DllImport("user32.dll")]
        private static extern bool GetLastInputInfo(ref LastInputInfo info);

        /// <summary>Milliseconds since the last keyboard or mouse input anywhere in Windows.</summary>
        private static uint IdleMs()
        {
            var info = new LastInputInfo { Size = (uint)Marshal.SizeOf(typeof(LastInputInfo)) };
            return GetLastInputInfo(ref info) ? unchecked((uint)Environment.TickCount - info.Time) : 0;
        }

        private void BreakTick()
        {
            var now = DateTime.UtcNow;
            double elapsed = (now - lastTick).TotalMilliseconds;
            lastTick = now;
            uint idle = IdleMs();
            if (idle >= 5 * 60_000)
            {
                activeMs = 0; // five quiet minutes away from the computer count as a break
                return;
            }
            if (ActiveForm == this && WindowState != FormWindowState.Minimized && idle < 2 * 60_000) activeMs += elapsed;
            int minutes = store.Settings.BreakMinutes;
            if (minutes > 0 && activeMs >= minutes * 60_000.0 && !breakBar.Visible && !fullscreen)
            {
                breakBar.Message = $"You have been browsing for {minutes} minutes. One minute of slow breathing or a quick stretch is good for your eyes, neck and mind.";
                breakBar.Visible = true;
                SetRowHeight(2, S(46));
            }
        }

        private void HideBreakBar()
        {
            breakBar.Visible = false;
            SetRowHeight(2, 0);
        }

        private void TakeBreak(string panel)
        {
            activeMs = 0;
            HideBreakBar();
            OpenCalm(panel);
        }

        private void SnoozeBreak()
        {
            activeMs = Math.Max(0, (store.Settings.BreakMinutes - 10) * 60_000.0);
            HideBreakBar();
        }

        // =================================================================================
        // Window state
        // =================================================================================

        private void RestoreWindowBounds()
        {
            var b = store.Settings.Bounds;
            var rect = b != null && b.Length == 4 ? new Rectangle(b[0], b[1], b[2], b[3]) : Rectangle.Empty;
            if (rect.Width >= 400 && rect.Height >= 300 && Screen.AllScreens.Any(sc => sc.WorkingArea.IntersectsWith(rect)))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = rect;
            }
            else
            {
                var area = Screen.PrimaryScreen.WorkingArea;
                Size = new Size(Math.Min(S(1280), area.Width - S(40)), Math.Min(S(860), area.Height - S(40)));
                StartPosition = FormStartPosition.CenterScreen;
            }
            if (store.Settings.Maximized) WindowState = FormWindowState.Maximized;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            var session = new Session();
            foreach (var t in tabs.Where(t => !t.IsPrivate))
            {
                var url = t.PendingUrl ?? t.Url;
                if (!string.IsNullOrEmpty(url)) session.Urls.Add(url);
            }
            session.Active = active != null && !active.IsPrivate ? Math.Max(0, tabs.Where(t => !t.IsPrivate).ToList().IndexOf(active)) : 0;
            store.SaveSession(session);
            if (!fullscreen)
            {
                var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                store.Settings.Bounds = new[] { r.X, r.Y, r.Width, r.Height };
                store.Settings.Maximized = WindowState == FormWindowState.Maximized;
            }
            store.SaveSettings();
            store.FlushHistory();
            breakTimer.Stop();
            flushTimer.Stop();
            foreach (var t in tabs) t.Controller?.Close();
        }
    }
}
