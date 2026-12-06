using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Halcyon
{
    internal static class Theme
    {
        public static readonly Color Strip = Hex(0x080C19);
        public static readonly Color Bg = Hex(0x0B1020);
        public static readonly Color Bar = Hex(0x111729);
        public static readonly Color Field = Hex(0x1C2338);
        public static readonly Color Hover = Hex(0x232B44);
        public static readonly Color Border = Hex(0x2A3350);
        public static readonly Color Text = Hex(0xE8ECF5);
        public static readonly Color Muted = Hex(0x8C96AD);
        public static readonly Color Accent = Hex(0x5EEAD4);
        public static readonly Color AccentInk = Hex(0x062B27);
        public static readonly Color Private = Hex(0xB794F6);
        public static readonly Color Info = Hex(0x0E2F33);

        public static Color Hex(int rgb) => Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);

        public static GraphicsPath Rounded(RectangleF r, float radius, bool bottom = true)
        {
            var p = new GraphicsPath();
            float d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            if (bottom)
            {
                p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
                p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            }
            else
            {
                p.AddLine(r.Right, r.Bottom, r.X, r.Bottom);
            }
            p.CloseFigure();
            return p;
        }

        /// <summary>Dark colours for menus.</summary>
        public sealed class MenuColors : ProfessionalColorTable
        {
            public override Color ToolStripDropDownBackground => Field;
            public override Color ImageMarginGradientBegin => Field;
            public override Color ImageMarginGradientMiddle => Field;
            public override Color ImageMarginGradientEnd => Field;
            public override Color MenuBorder => Border;
            public override Color MenuItemBorder => Hover;
            public override Color MenuItemSelected => Hover;
            public override Color MenuItemSelectedGradientBegin => Hover;
            public override Color MenuItemSelectedGradientEnd => Hover;
            public override Color MenuItemPressedGradientBegin => Hover;
            public override Color MenuItemPressedGradientEnd => Hover;
            public override Color SeparatorDark => Border;
            public override Color SeparatorLight => Field;
            public override Color CheckBackground => Hover;
            public override Color CheckSelectedBackground => Hover;
        }

        public sealed class MenuRenderer : ToolStripProfessionalRenderer
        {
            public MenuRenderer() : base(new MenuColors()) => RoundedEdges = false;

            protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
            {
                e.TextColor = e.Item.Enabled ? Text : Muted;
                base.OnRenderItemText(e);
            }

            protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
            {
                e.ArrowColor = Muted;
                base.OnRenderArrow(e);
            }

            protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
            {
                var r = e.ImageRectangle;
                Icons.Draw(e.Graphics, IconKind.Check, r, Accent);
            }
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

        /// <summary>Dark title bar on Windows 10 (2004+) and 11; ignored elsewhere.</summary>
        public static void DarkTitleBar(IntPtr hwnd)
        {
            int on = 1;
            try
            {
                if (DwmSetWindowAttribute(hwnd, 20, ref on, sizeof(int)) != 0) DwmSetWindowAttribute(hwnd, 19, ref on, sizeof(int));
            }
            catch (DllNotFoundException)
            {
            }
            catch (EntryPointNotFoundException)
            {
            }
        }
    }

    internal enum IconKind { Back, Forward, Reload, Stop, Home, Menu, Leaf, Plus, Star, StarOn, Shield, Close, Up, Down, Search, Private, Check }

    /// <summary>Line icons on a 24×24 grid (the same shapes as the Android version).</summary>
    internal static class Icons
    {
        public static void Draw(Graphics g, IconKind kind, RectangleF r, Color c, float stroke = 1.9f)
        {
            float s = Math.Min(r.Width, r.Height) / 24f;
            var state = g.Save();
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TranslateTransform(r.X + (r.Width - 24 * s) / 2, r.Y + (r.Height - 24 * s) / 2);
            g.ScaleTransform(s, s);
            using (var pen = new Pen(c, stroke) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
            using (var brush = new SolidBrush(c))
            {
                switch (kind)
                {
                    case IconKind.Back:
                        g.DrawLine(pen, 19, 12, 5, 12);
                        g.DrawLines(pen, new[] { P(11, 6), P(5, 12), P(11, 18) });
                        break;
                    case IconKind.Forward:
                        g.DrawLine(pen, 5, 12, 19, 12);
                        g.DrawLines(pen, new[] { P(13, 6), P(19, 12), P(13, 18) });
                        break;
                    case IconKind.Reload:
                        g.DrawArc(pen, 5, 5, 14, 14, 0, 270);
                        g.DrawLines(pen, new[] { P(9.5f, 2), P(12.5f, 5), P(9.5f, 8) });
                        break;
                    case IconKind.Stop:
                    case IconKind.Close:
                        g.DrawLine(pen, 6.5f, 6.5f, 17.5f, 17.5f);
                        g.DrawLine(pen, 17.5f, 6.5f, 6.5f, 17.5f);
                        break;
                    case IconKind.Home:
                        g.DrawLines(pen, new[] { P(3.5f, 11.5f), P(12, 4), P(20.5f, 11.5f) });
                        g.DrawLines(pen, new[] { P(6, 10), P(6, 20), P(18, 20), P(18, 10) });
                        g.DrawLines(pen, new[] { P(10.5f, 20), P(10.5f, 15), P(13.5f, 15), P(13.5f, 20) });
                        break;
                    case IconKind.Menu:
                        g.DrawLine(pen, 5, 7, 19, 7);
                        g.DrawLine(pen, 5, 12, 19, 12);
                        g.DrawLine(pen, 5, 17, 19, 17);
                        break;
                    case IconKind.Leaf:
                        using (var path = new GraphicsPath())
                        {
                            path.AddBezier(4.5f, 19.5f, 4.5f, 9.5f, 10.5f, 4, 20, 4);
                            path.AddBezier(20, 4, 20, 13.5f, 14.5f, 19.5f, 4.5f, 19.5f);
                            g.DrawPath(pen, path);
                        }
                        g.DrawLine(pen, 4.5f, 19.5f, 14, 10);
                        break;
                    case IconKind.Plus:
                        g.DrawLine(pen, 12, 5, 12, 19);
                        g.DrawLine(pen, 5, 12, 19, 12);
                        break;
                    case IconKind.Star:
                    case IconKind.StarOn:
                        var pts = new PointF[10];
                        for (int i = 0; i < 10; i++)
                        {
                            double a = Math.PI / 5 * i - Math.PI / 2;
                            float rr = i % 2 == 0 ? 9.5f : 4.2f;
                            pts[i] = P(12 + (float)(rr * Math.Cos(a)), 13 + (float)(rr * Math.Sin(a)));
                        }
                        if (kind == IconKind.StarOn) g.FillPolygon(brush, pts);
                        g.DrawPolygon(pen, pts);
                        break;
                    case IconKind.Shield:
                        using (var path = new GraphicsPath())
                        {
                            path.AddLine(12, 3, 19, 6);
                            path.AddLine(19, 6, 19, 11);
                            path.AddBezier(19, 11, 19, 16, 16, 19.5f, 12, 21);
                            path.AddBezier(12, 21, 8, 19.5f, 5, 16, 5, 11);
                            path.AddLine(5, 11, 5, 6);
                            path.CloseFigure();
                            g.DrawPath(pen, path);
                        }
                        g.DrawLines(pen, new[] { P(9, 12), P(11.2f, 14.2f), P(15.5f, 9.8f) });
                        break;
                    case IconKind.Up:
                        g.DrawLines(pen, new[] { P(6, 15), P(12, 9), P(18, 15) });
                        break;
                    case IconKind.Down:
                        g.DrawLines(pen, new[] { P(6, 9), P(12, 15), P(18, 9) });
                        break;
                    case IconKind.Search:
                        g.DrawEllipse(pen, 4.5f, 4.5f, 12, 12);
                        g.DrawLine(pen, 15, 15, 20, 20);
                        break;
                    case IconKind.Private:
                        g.DrawLines(pen, new[] { P(3.5f, 10), P(7.5f, 10), P(9, 4.5f), P(15, 4.5f), P(16.5f, 10), P(20.5f, 10) });
                        g.DrawEllipse(pen, 4.5f, 13, 6, 6);
                        g.DrawEllipse(pen, 13.5f, 13, 6, 6);
                        g.DrawLine(pen, 10.5f, 16, 13.5f, 16);
                        break;
                    case IconKind.Check:
                        g.DrawLines(pen, new[] { P(5, 12.5f), P(10, 17.5f), P(19, 7) });
                        break;
                }
            }
            g.Restore(state);
        }

        private static PointF P(float x, float y) => new PointF(x, y);
    }

    /// <summary>Flat icon button with a rounded hover background.</summary>
    internal sealed class IconButton : Control
    {
        private bool hover, down;
        private IconKind kind;

        public IconButton(IconKind kind)
        {
            this.kind = kind;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer
                     | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            SetStyle(ControlStyles.Selectable, false);
            TabStop = false;
            BackColor = Color.Transparent;
        }

        public IconKind Kind
        {
            get => kind;
            set { if (kind != value) { kind = value; Invalidate(); } }
        }

        public Color IconColor { get; set; } = Theme.Text;

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            if (Enabled && (hover || down))
            {
                using (var b = new SolidBrush(down ? Theme.Border : Theme.Hover))
                using (var p = Theme.Rounded(new RectangleF(1, 1, Width - 2, Height - 2), Math.Min(Width, Height) / 3.2f))
                    g.FillPath(b, p);
            }
            float pad = Math.Min(Width, Height) * 0.25f;
            var c = Enabled ? IconColor : Color.FromArgb(80, Theme.Text);
            Icons.Draw(g, kind, new RectangleF(pad, pad, Width - 2 * pad, Height - 2 * pad), c);
        }

        protected override void OnEnabledChanged(EventArgs e)
        {
            base.OnEnabledChanged(e);
            Invalidate();
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }
    }

    /// <summary>Rounded text button (primary = accent colour).</summary>
    internal sealed class PillButton : Control
    {
        private bool hover;

        public PillButton(string text, bool primary)
        {
            Text = text;
            Primary = primary;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer
                     | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
            Cursor = Cursors.Hand;
        }

        public bool Primary { get; }

        public Size Measure(Font font, int padX, int height) =>
            new Size(TextRenderer.MeasureText(Text, font).Width + 2 * padX, height);

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var bg = Primary ? (hover ? ControlPaint.Light(Theme.Accent, 0.3f) : Theme.Accent) : (hover ? Theme.Border : Theme.Hover);
            using (var b = new SolidBrush(bg))
            using (var p = Theme.Rounded(new RectangleF(0, 0, Width - 1, Height - 1), (Height - 1) / 2f))
                g.FillPath(b, p);
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, Primary ? Theme.AccentInk : Theme.Text,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }
    }

    /// <summary>The rounded address field with a status icon (search, tracker shield, private).</summary>
    internal sealed class AddressBox : Control
    {
        public readonly TextBox Input = new TextBox();
        private readonly Func<int, int> s;

        private static readonly Font CountFont = new Font("Segoe UI", 8.5f, FontStyle.Bold);

        public AddressBox(Func<int, int> scale)
        {
            s = scale;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Input.BorderStyle = BorderStyle.None;
            Input.BackColor = Theme.Field;
            Input.ForeColor = Theme.Text;
            Input.Font = new Font("Segoe UI", 10.5f);
            Input.GotFocus += (a, b) => Invalidate();
            Input.LostFocus += (a, b) => Invalidate();
            Controls.Add(Input);
            Cursor = Cursors.IBeam;
        }

        /// <summary>Trackers blocked on the current page (shown next to the shield).</summary>
        public int Blocked { get; set; }
        public bool IsPrivate { get; set; }
        public bool IsStart { get; set; }

        protected override void OnLayout(LayoutEventArgs e)
        {
            base.OnLayout(e);
            int left = s(IsStart ? 36 : (Blocked > 0 ? 58 : 36));
            int h = Input.PreferredHeight;
            Input.SetBounds(left, (Height - h) / 2, Math.Max(10, Width - left - s(14)), h);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Parent?.BackColor ?? Theme.Bar);
            var r = new RectangleF(0.5f, 0.5f, Width - 1, Height - 1);
            using (var b = new SolidBrush(Theme.Field))
            using (var p = Theme.Rounded(r, (Height - 1) / 2f))
            {
                g.FillPath(b, p);
                if (Input.Focused)
                    using (var pen = new Pen(IsPrivate ? Theme.Private : Theme.Accent, 1.5f))
                        g.DrawPath(pen, p);
            }
            var icon = new RectangleF(s(12), (Height - s(18)) / 2f, s(18), s(18));
            if (IsPrivate)
            {
                Icons.Draw(g, IconKind.Private, icon, Theme.Private);
            }
            else if (IsStart)
            {
                Icons.Draw(g, IconKind.Search, icon, Theme.Muted);
            }
            else
            {
                Icons.Draw(g, IconKind.Shield, icon, Blocked > 0 ? Theme.Accent : Theme.Muted);
                if (Blocked > 0)
                    TextRenderer.DrawText(g, Blocked.ToString(), CountFont,
                        new Rectangle(s(31), 0, s(24), Height), Theme.Accent, TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            Input.Focus();
            Input.SelectAll();
        }
    }

    /// <summary>Custom-drawn tab strip: favicon or spinner, title, close button, "+" for a new tab.</summary>
    internal sealed class TabStrip : Control
    {
        private readonly List<BrowserTab> tabs;
        private readonly Func<int, int> s;
        private readonly Timer spinner = new Timer { Interval = 50 };
        private readonly ToolTip tip = new ToolTip();
        private int hoverIndex = -1;
        private bool hoverClose, hoverPlus;
        private float angle;
        private string tipText;

        public TabStrip(List<BrowserTab> tabs, Func<int, int> scale)
        {
            this.tabs = tabs;
            s = scale;
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            BackColor = Theme.Strip;
            Font = new Font("Segoe UI", 9.5f);
            spinner.Tick += (a, b) =>
            {
                angle = (angle + 24) % 360;
                if (!tabs.Exists(t => t.Loading)) spinner.Stop();
                Invalidate();
            };
        }

        public BrowserTab Active { get; set; }
        public event Action<BrowserTab> TabSelected;
        public event Action<BrowserTab> TabClosing;
        public event Action NewTab;

        public void Repaint()
        {
            if (tabs.Exists(t => t.Loading) && !spinner.Enabled) spinner.Start();
            Invalidate();
        }

        private int TabWidth()
        {
            if (tabs.Count == 0) return 0;
            int avail = Width - s(10) - s(40);
            return Math.Max(s(44), Math.Min(s(230), avail / tabs.Count));
        }

        private Rectangle TabRect(int i) => new Rectangle(s(8) + i * TabWidth(), s(6), TabWidth(), Height - s(6));

        private Rectangle CloseRect(Rectangle tab) => new Rectangle(tab.Right - s(28), tab.Y + (tab.Height - s(20)) / 2, s(20), s(20));

        private Rectangle PlusRect()
        {
            int x = s(8) + tabs.Count * TabWidth() + s(6);
            return new Rectangle(x, s(6) + (Height - s(6) - s(28)) / 2, s(28), s(28));
        }

        private bool ShowClose(int i) => tabs[i] == Active || i == hoverIndex ? TabWidth() >= s(60) : TabWidth() >= s(110);

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Theme.Strip);
            for (int i = 0; i < tabs.Count; i++)
            {
                var t = tabs[i];
                var r = TabRect(i);
                bool active = t == Active;
                if (active || i == hoverIndex)
                {
                    using (var b = new SolidBrush(active ? Theme.Bar : Theme.Hex(0x10162A)))
                    using (var p = Theme.Rounded(new RectangleF(r.X, r.Y, r.Width, r.Height + 2), s(9), false))
                        g.FillPath(b, p);
                }
                else if (i + 1 < tabs.Count && tabs[i + 1] != Active && i + 1 != hoverIndex)
                {
                    using (var pen = new Pen(Theme.Border))
                        g.DrawLine(pen, r.Right, r.Y + s(9), r.Right, r.Bottom - s(9));
                }
                if (t.IsPrivate && active)
                    using (var pen = new Pen(Theme.Private, s(2)))
                        g.DrawLine(pen, r.X + s(12), r.Y + 1, r.Right - s(12), r.Y + 1);

                var icon = new Rectangle(r.X + s(12), r.Y + (r.Height - s(16)) / 2, s(16), s(16));
                if (t.Loading)
                {
                    using (var pen = new Pen(Theme.Accent, s(2)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                        g.DrawArc(pen, icon.X + 1, icon.Y + 1, icon.Width - 2, icon.Height - 2, angle, 270);
                }
                else if (t.Favicon != null)
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.DrawImage(t.Favicon, icon);
                }
                else
                {
                    Icons.Draw(g, t.IsPrivate ? IconKind.Private : IconKind.Leaf, icon, t.IsPrivate ? Theme.Private : Theme.Accent);
                }

                bool close = ShowClose(i);
                int textRight = close ? r.Right - s(32) : r.Right - s(10);
                var textRect = new Rectangle(icon.Right + s(8), r.Y, Math.Max(0, textRight - icon.Right - s(8)), r.Height);
                TextRenderer.DrawText(g, t.DisplayTitle, Font, textRect, active ? Theme.Text : Theme.Muted,
                    TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
                if (close)
                {
                    var cr = CloseRect(r);
                    if (i == hoverIndex && hoverClose)
                        using (var b = new SolidBrush(Theme.Border))
                            g.FillEllipse(b, cr);
                    Icons.Draw(g, IconKind.Close, RectangleF.Inflate(cr, -s(4), -s(4)), active ? Theme.Text : Theme.Muted, 2.4f);
                }
            }
            var plus = PlusRect();
            if (hoverPlus)
                using (var b = new SolidBrush(Theme.Hover))
                    g.FillEllipse(b, plus);
            Icons.Draw(g, IconKind.Plus, RectangleF.Inflate(plus, -s(6), -s(6)), Theme.Text);
        }

        private int HitTab(Point p)
        {
            for (int i = 0; i < tabs.Count; i++)
                if (TabRect(i).Contains(p)) return i;
            return -1;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            int i = HitTab(e.Location);
            bool c = i >= 0 && ShowClose(i) && CloseRect(TabRect(i)).Contains(e.Location);
            bool p = PlusRect().Contains(e.Location);
            if (i != hoverIndex || c != hoverClose || p != hoverPlus)
            {
                hoverIndex = i;
                hoverClose = c;
                hoverPlus = p;
                Invalidate();
                var text = p ? "New tab (Ctrl+T)" : c ? "Close tab (Ctrl+W)" : i >= 0 ? tabs[i].TooltipText : null;
                if (text != tipText)
                {
                    tipText = text;
                    tip.SetToolTip(this, text);
                }
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hoverIndex = -1;
            hoverClose = hoverPlus = false;
            Invalidate();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            int i = HitTab(e.Location);
            if (e.Button == MouseButtons.Middle && i >= 0)
            {
                TabClosing?.Invoke(tabs[i]);
            }
            else if (e.Button == MouseButtons.Left)
            {
                if (PlusRect().Contains(e.Location)) NewTab?.Invoke();
                else if (i >= 0 && ShowClose(i) && CloseRect(TabRect(i)).Contains(e.Location)) TabClosing?.Invoke(tabs[i]);
                else if (i >= 0) TabSelected?.Invoke(tabs[i]);
            }
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            base.OnMouseDoubleClick(e);
            if (e.Button == MouseButtons.Left && HitTab(e.Location) < 0 && !PlusRect().Contains(e.Location)) NewTab?.Invoke();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                spinner.Dispose();
                tip.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>A bar under the toolbar with a message and buttons (used for the break reminder).</summary>
    internal sealed class InfoBar : Control
    {
        private readonly Label label = new Label();
        private readonly List<PillButton> buttons = new List<PillButton>();
        private readonly IconButton close = new IconButton(IconKind.Close) { IconColor = Theme.Muted };
        private readonly Func<int, int> s;

        public InfoBar(Func<int, int> scale)
        {
            s = scale;
            BackColor = Theme.Info;
            label.ForeColor = Theme.Text;
            label.AutoEllipsis = true;
            label.TextAlign = ContentAlignment.MiddleLeft;
            label.Font = new Font("Segoe UI", 10f);
            Controls.Add(label);
            Controls.Add(close);
            close.Click += (a, b) => Closed?.Invoke();
            Visible = false;
        }

        public event Action Closed;

        public string Message
        {
            get => label.Text;
            set => label.Text = value;
        }

        public void AddButton(string text, bool primary, Action click)
        {
            var b = new PillButton(text, primary) { Font = new Font("Segoe UI", 9.5f, primary ? FontStyle.Bold : FontStyle.Regular) };
            b.Click += (a, e) => click();
            buttons.Add(b);
            Controls.Add(b);
        }

        protected override void OnLayout(LayoutEventArgs e)
        {
            base.OnLayout(e);
            int x = Width - s(6) - s(34);
            close.SetBounds(x, (Height - s(34)) / 2, s(34), s(34));
            for (int i = buttons.Count - 1; i >= 0; i--)
            {
                var size = buttons[i].Measure(buttons[i].Font, s(16), s(30));
                x -= size.Width + s(8);
                buttons[i].SetBounds(x, (Height - size.Height) / 2, size.Width, size.Height);
            }
            label.SetBounds(s(44), 0, Math.Max(0, x - s(52)), Height);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Icons.Draw(e.Graphics, IconKind.Leaf, new RectangleF(s(14), (Height - s(20)) / 2f, s(20), s(20)), Theme.Accent);
        }
    }

    /// <summary>Find-in-page bar.</summary>
    internal sealed class FindBar : Control
    {
        public readonly TextBox Input = new TextBox();
        public readonly IconButton Prev = new IconButton(IconKind.Up);
        public readonly IconButton Next = new IconButton(IconKind.Down);
        public readonly IconButton CloseButton = new IconButton(IconKind.Close);
        private readonly Label count = new Label();
        private readonly Func<int, int> s;

        public FindBar(Func<int, int> scale)
        {
            s = scale;
            BackColor = Theme.Bar;
            Input.BorderStyle = BorderStyle.FixedSingle;
            Input.BackColor = Theme.Field;
            Input.ForeColor = Theme.Text;
            Input.Font = new Font("Segoe UI", 10f);
            count.ForeColor = Theme.Muted;
            count.TextAlign = ContentAlignment.MiddleLeft;
            count.Font = new Font("Segoe UI", 9.5f);
            Controls.AddRange(new Control[] { Input, count, Prev, Next, CloseButton });
            Visible = false;
        }

        public string Count
        {
            set => count.Text = value;
        }

        protected override void OnLayout(LayoutEventArgs e)
        {
            base.OnLayout(e);
            int x = Width - s(8);
            foreach (var b in new Control[] { CloseButton, Next, Prev })
            {
                x -= s(34);
                b.SetBounds(x, (Height - s(32)) / 2, s(34), s(32));
            }
            count.SetBounds(x - s(110), 0, s(104), Height);
            int w = Math.Min(s(320), x - s(130));
            Input.SetBounds(x - s(120) - w, (Height - Input.PreferredHeight) / 2, w, Input.PreferredHeight);
        }
    }
}
