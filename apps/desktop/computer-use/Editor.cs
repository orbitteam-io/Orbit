using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

namespace OrbitComputer;

// The person selects a blank Windows Notepad document by focusing it. No browser, terminal, shell or arbitrary target.
internal sealed class Editor(Lease lease, Action<Bitmap> frame) : ISurface
{
  private nint target;
  private AutomationElement? editor;
  private int pid;
  private Point point;
  private long deadline;
  private static void Require(bool ok)
  {
    if (!ok) throw new InvalidOperationException("Controle interrompido. Use o Bloco de Notas do Windows com uma página vazia visível.");
  }
  private void Guard()
  {
    lease.Check();
    Require(target != 0 && Native.GetForegroundWindow() == target && Environment.TickCount64 < deadline);
    Native.GetWindowThreadProcessId(target, out int current);
    Require(current == pid && Native.IsWindowVisible(target));
    foreach (var key in new[] { Keys.ControlKey, Keys.Menu, Keys.ShiftKey, Keys.LWin, Keys.RWin, Keys.Escape, Keys.LButton, Keys.RButton })
      if ((Native.GetAsyncKeyState((int)key) & 0x8000) != 0) throw new OperationCanceledException();
    lease.Check();
  }
  private void VerifyEditor()
  {
    Guard();
    var focus = AutomationElement.FocusedElement;
    Require(focus != null && Automation.Compare(focus, editor!) && focus.Current.ProcessId == pid &&
        !focus.Current.IsPassword && focus.Current.IsEnabled && !focus.Current.IsOffscreen);
    Guard();
  }
  public void Observe()
  {
    lease.Check();
    deadline = Environment.TickCount64 + 180000;
    target = Native.GetForegroundWindow();
    Native.GetWindowThreadProcessId(target, out pid);
    using var process = Process.GetProcessById(pid);
    string file = process.MainModule?.FileName ?? "";
    string stock = Path.Combine(Environment.SystemDirectory, "notepad.exe");
    string apps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WindowsApps", "Microsoft.WindowsNotepad_");
    Require(file.Equals(stock, StringComparison.OrdinalIgnoreCase) ||
      (file.StartsWith(apps, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(file).Equals("Notepad.exe", StringComparison.OrdinalIgnoreCase)));
    editor = AutomationElement.FocusedElement;
    VerifyEditor();
    var type = editor.Current.ControlType;
    Require(type == ControlType.Document || type == ControlType.Edit);
    var rect = editor.Current.BoundingRectangle;
    Require(!rect.IsEmpty && rect.Width > 140 && rect.Height > 70);
    point = new Point((int)(rect.Left + rect.Width / 2), (int)(rect.Top + rect.Height / 2));
    Require(Screen.FromPoint(point).Bounds.Contains(point));
    // Only an unobstructed fragment of the selected editor is read. Never take a picture of the desktop.
    var area = new Rectangle(point.X - 60, point.Y - 24, 120, 48);
    foreach (var dx in new[] { area.Left, point.X, area.Right - 1 })
      foreach (var dy in new[] { area.Top, point.Y, area.Bottom - 1 })
        Require(Native.GetAncestor(Native.WindowFromPoint(new Point(dx, dy)), 2) == target);
    Require(Read() == "");
    Guard();
    var picture = new Bitmap(area.Width, area.Height);
    try
    {
      using (var g = Graphics.FromImage(picture)) g.CopyFromScreen(area.Location, System.Drawing.Point.Empty, area.Size);
      VerifyEditor(); frame(picture);
    }
    catch { picture.Dispose(); throw; }
  }
  public string Read()
  {
    VerifyEditor();
    var pattern = (TextPattern)editor!.GetCurrentPattern(TextPattern.Pattern);
    var text = Job.Normalize(pattern.DocumentRange.GetText(33000));
    // RichEdit may include a synthetic final newline.
    return text.EndsWith('\n') ? text[..^1] : text;
  }
  public void Point()
  {
    VerifyEditor();
    Require(Native.GetAncestor(Native.WindowFromPoint(point), 2) == target);
    Require(Native.SetCursorPos(point.X, point.Y));
    Thread.Sleep(100);
  }
  public void Click()
  {
    VerifyEditor();
    var atPoint = AutomationElement.FromPoint(new System.Windows.Point(point.X, point.Y));
    Require(Automation.Compare(atPoint, editor!) && Cursor.Position == point &&
        Native.GetAncestor(Native.WindowFromPoint(point), 2) == target);
    Guard(); Native.Send([Native.Mouse(2), Native.Mouse(4)]);
    Thread.Sleep(100);
  }
  public void Insert(Rune value)
  {
    VerifyEditor();
    // Only Unicode text is accepted. No virtual-key combinations, paste or clipboard access.
    var chars = (value.Value == 10 ? "\r" : value.ToString()).ToCharArray();
    var input = new Native.Input[chars.Length * 2];
    for (int i = 0; i < chars.Length; i++)
    {
      input[i * 2] = Native.Unicode(chars[i], false);
      input[i * 2 + 1] = Native.Unicode(chars[i], true);
    }
    Guard(); Native.Send(input);
    Thread.Sleep(9);
  }
}
internal static class Native
{
  [DllImport("user32.dll")] internal static extern nint GetForegroundWindow();
  [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(nint hwnd, out int processId);
  [DllImport("user32.dll")] internal static extern bool IsWindowVisible(nint hwnd);
  [DllImport("user32.dll")] internal static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] internal static extern nint WindowFromPoint(Point pt);
  [DllImport("user32.dll")] internal static extern nint GetAncestor(nint hwnd, uint flags);
  [DllImport("user32.dll")] internal static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] internal static extern bool RegisterHotKey(nint hwnd, int id, uint modifiers, uint key);
  [DllImport("user32.dll")] internal static extern bool UnregisterHotKey(nint hwnd, int id);
  [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] input, int size);
  // Win64 INPUT (8-byte header, 32-byte union).
  [StructLayout(LayoutKind.Explicit, Size = 40)]
  internal struct Input
  {
    [FieldOffset(0)] internal uint type;
    [FieldOffset(10)] internal ushort scan;
    [FieldOffset(12)] internal uint keyboardFlags;
    [FieldOffset(20)] internal uint mouseFlags;
  }
  internal static Input Mouse(uint flags) => new() { mouseFlags = flags };
  internal static Input Unicode(char c, bool release) => new() { type = 1, scan = c, keyboardFlags = release ? 6u : 4u };
  internal static void Send(Input[] inputs)
  {
    if (IntPtr.Size != 8 || SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<Input>()) != inputs.Length)
      throw new InvalidOperationException("Windows não confirmou a entrada. Confira o documento.");
  }
}
