using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace OrbitComputer;

internal static class Program
{
  [STAThread]
  public static int Main(string[] args)
  {
    if (args.Length == 1 && args[0] == "--self-test") return Proof.Run();
    if (args.Length != 0) return 2;
    using var gate = new System.Threading.Mutex(true, @"Local\CyryxOrbitComputer_v1", out var first);
    if (!first) return 3;
    ApplicationConfiguration.Initialize();
    Application.Run(new Window());
    return 0;
  }
}
internal sealed class Window : Form
{
  private readonly Color ink = Color.FromArgb(26, 30, 38), soft = Color.FromArgb(90, 102, 122);
  private readonly Label note, state, author;
  private readonly Button permission, open, start, stop;
  private readonly TextBox document;
  private readonly PictureBox frame;
  private Job? job;
  private Lease? current;
  private bool disabled;
  private const int Shortcut = 720;
  public Window()
  {
    Text = "Orbit    /    Computer use";
    Font = new Font("Segoe UI", 10);
    BackColor = Color.White;
    ClientSize = new Size(890, 594);
    MaximizeBox = false; FormBorderStyle = FormBorderStyle.FixedSingle; StartPosition = FormStartPosition.CenterScreen;
    AutoScaleDimensions = new SizeF(96, 96);
    AutoScaleMode = AutoScaleMode.Dpi;
    var rail = new Panel { Bounds = new Rectangle(0, 0, 200, 594), BackColor = Color.FromArgb(245, 247, 249) };
    Controls.Add(rail);
    Label TextAt(Control parent, string value, int left, int top, int width, int height, float size, bool bold = false)
    {
      var label = new Label
      {
        Text = value,
        Bounds = new Rectangle(left, top, width, height),
        AutoEllipsis = true,
        Font = new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular),
        ForeColor = bold ? ink : soft,
        UseMnemonic = false
      };
      parent.Controls.Add(label); return label;
    }
    Button ActionAt(string value, int left, int top, int width, Color fill, Color color)
    {
      var b = new Button
      {
        Text = value,
        Bounds = new Rectangle(left, top, width, 40),
        Cursor = Cursors.Hand,
        FlatStyle = FlatStyle.Flat,
        BackColor = fill,
        ForeColor = color,
        Font = new Font("Segoe UI", 10, FontStyle.Bold)
      };
      b.FlatAppearance.BorderSize = 0;
      Controls.Add(b); return b;
    }
    TextAt(rail, "◉   Orbit", 23, 30, 160, 44, 19, true);
    TextAt(rail, "ESTE COMPUTADOR", 23, 113, 170, 27, 8, true);
    TextAt(rail, Environment.MachineName, 23, 142, 164, 50, 10);
    TextAt(rail, "ENTREGA DE", 23, 219, 158, 24, 8, true);
    author = TextAt(rail, "Nenhuma entrega", 23, 249, 156, 65, 11);
    TextAt(rail, "Parada de emergência", 23, 480, 166, 44, 10, true);
    TextAt(rail, "Ctrl + Shift + F8", 23, 527, 170, 35, 11);
    TextAt(this, "Computer use", 233, 28, 520, 42, 19, true);
    TextAt(this, "Controlar este computador", 235, 91, 431, 33, 13, true);
    state = TextAt(this, "", 235, 128, 429, 74, 10);
    permission = ActionAt("", 691, 102, 165, Color.FromArgb(234, 238, 244), ink);
    permission.Click += (_, _) => Toggle();
    TextAt(this, "Entrega do Orbi", 235, 222, 390, 32, 12, true);
    open = ActionAt("Abrir arquivo .orbi", 678, 211, 178, Color.FromArgb(234, 238, 244), ink);
    open.Click += (_, _) => Import();
    AllowDrop = true;
    DragEnter += (_, e) =>
    {
      e.Effect = current == null && e.Data?.GetDataPresent(DataFormats.UnicodeText) == true ? DragDropEffects.Copy : DragDropEffects.None;
    };
    DragDrop += (_, e) =>
    {
      if (current != null || e.Data?.GetData(DataFormats.UnicodeText) is not string payload) return;
      if (payload.StartsWith("OrbitDocument/1 ", StringComparison.Ordinal))
        LoadJob(() => payload["OrbitDocument/1 ".Length..]);
    };
    document = new TextBox
    {
      Bounds = new Rectangle(236, 268, 620, 135),
      ReadOnly = true,
      Multiline = true,
      BackColor = Color.FromArgb(248, 250, 252),
      BorderStyle = BorderStyle.FixedSingle,
      ScrollBars = ScrollBars.Vertical,
      Text = "Arraste a entrega do Orbit para cá ou abra um arquivo .orbi. Confira o texto antes de iniciar.",
      AccessibleName = "Prévia do texto"
    };
    Controls.Add(document);
    note = TextAt(this, "Abra uma página vazia no Bloco de Notas. Inicie a tarefa e coloque o cursor nessa página em até 8 segundos.", 235, 423, 480, 78, 10);
    frame = new PictureBox { Bounds = new Rectangle(735, 429, 120, 48), SizeMode = PictureBoxSizeMode.Zoom, AccessibleName = "Recorte local do editor" };
    Controls.Add(frame);
    start = ActionAt("Iniciar digitação", 235, 514, 238, ink, Color.White);
    stop = ActionAt("Parar", 691, 514, 165, Color.FromArgb(186, 39, 48), Color.White);
    start.Click += async (_, _) => await Work();
    stop.Click += (_, _) => Stop();
    FormClosing += (_, _) => Stop();
    Resize += (_, _) => { if (WindowState == FormWindowState.Minimized) Stop(); };
    RefreshControls();
  }
  private void RefreshControls()
  {
    bool on = !disabled && Consent.Enabled, busy = current != null;
    state.Text = on ? "Permitido nesta conta. O Orbi pode ver um recorte do editor, mover o mouse e digitar na página vazia. Desative para pedir novamente." :
        "Desligado. Permita uma vez nesta conta e computador para usar o mouse e o teclado em um documento vazio do Bloco de Notas.";
    permission.Text = on ? "Desativar" : "Permitir";
    permission.Enabled = !busy || on;
    open.Enabled = !busy;
    start.Enabled = !busy && on && job != null;
    stop.Enabled = busy;
  }
  private void Toggle()
  {
    bool on = !disabled && Consent.Enabled;
    if (on) { disabled = true; Stop(); }
    else if (MessageBox.Show(this, "Permitir neste computador? O Orbi poderá ver um recorte local do documento, mover o mouse, clicar e digitar o texto que você iniciar no Bloco de Notas. O acesso será lembrado nesta conta até ser desativado. Pare pelo botão Parar ou Ctrl + Shift + F8.", "Orbit · Permissão do computador", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
    try
    {
      Consent.Set(!on); disabled = on;
      note.Text = on ? "Permissão removida. Uma nova tarefa exigirá consentimento." : "Permissão registrada. Nenhuma tarefa foi iniciada.";
    }
    catch { disabled = true; note.Text = "Falha ao alterar a permissão local. O controle foi bloqueado nesta sessão. Confira a permissão antes de reabrir."; }
    RefreshControls();
  }
  private void Import()
  {
    using var d = new OpenFileDialog { Filter = "Entrega do Orbit|*.orbi", CheckFileExists = true, Multiselect = false };
    if (d.ShowDialog(this) != DialogResult.OK) return;
    LoadJob(() =>
    {
      if (Path.GetExtension(d.FileName).ToLowerInvariant() != ".orbi" || new FileInfo(d.FileName).Length > 65536) throw new InvalidDataException();
      return File.ReadAllText(d.FileName);
    });
  }
  private void LoadJob(Func<string> read)
  {
    ClearFrame();
    try
    {
      job = Job.Parse(read());
      author.Text = job.orbi;
      document.Text = job.text.ReplaceLineEndings();
      note.Text = "Confira o conteúdo. Ao iniciar, selecione uma página vazia do Bloco de Notas dentro de 8 segundos. O nome do Orbi é informado pelo arquivo.";
    }
    catch { job = null; author.Text = "Sem entrega"; document.Clear(); note.Text = "Arquivo inválido ou grande demais. Exporte novamente no Orbit."; }
    RefreshControls();
  }
  private void ClearFrame() { var previous = frame.Image; frame.Image = null; previous?.Dispose(); }
  private void Stop() { current?.Stop(); ClearFrame(); if (current != null) note.Text = "Controle interrompido."; }
  protected override void WndProc(ref Message m)
  {
    if (m.Msg == 0x0312 && (int)m.WParam == Shortcut) { Stop(); return; }
    base.WndProc(ref m);
  }
  private async Task Work()
  {
    if (job == null || !Consent.Enabled || disabled || current != null) return;
    if (!Native.RegisterHotKey(Handle, Shortcut, 0x4006, (uint)Keys.F8))
    {
      note.Text = "O atalho de parada não está disponível. Nada foi iniciado."; return;
    }
    var task = job;
    var lease = current = new Lease();
    var original = Bounds;
    var buttonPosition = stop.Bounds;
    var framePosition = frame.Bounds;
    var statusPosition = note.Bounds;
    var screenArea = Screen.FromControl(this).WorkingArea;
    // Keep the Stop command in view while freeing the center of the document.
    TopMost = true; RefreshControls();
    int Dp(int n) => (int)Math.Round(n * DeviceDpi / 96d);
    stop.Bounds = new Rectangle(Dp(481), Dp(12), Dp(112), Dp(42));
    frame.Bounds = new Rectangle(Dp(350), Dp(9), Dp(120), Dp(48));
    frame.BringToFront();
    note.Bounds = new Rectangle(Dp(12), Dp(8), Dp(333), Dp(70));
    stop.BringToFront(); note.BringToFront();
    foreach (Control c in Controls) c.Visible = c == stop || c == note || c == frame;
    ClientSize = new Size(Dp(606), Dp(82));
    Location = new Point(screenArea.Right - Width - 12, screenArea.Top + 8);
    try
    {
      for (int n = 8; n > 0; n--)
      {
        note.Text = $"Selecione uma página vazia do Bloco de Notas. Início em {n} s. Ctrl + Shift + F8 para parar.";
        await Task.Delay(1000);
        lease.Check();
      }
      if (!Consent.Enabled) throw new OperationCanceledException();
      note.Text = "Verificando o editor. Mudar o foco interrompe a operação.";
      var progress = new Progress<int>(n => { if (current == lease && lease.Active) note.Text = $"Digitando no Bloco de Notas · {n} de {task.text.Length} caracteres"; });
      var screen = new Editor(lease, b => BeginInvoke(() =>
      {
        if (current == lease && lease.Active && !disabled) frame.Image = b; else b.Dispose();
      }));
      await Task.Run(() => lease.Compose(screen, task, ((IProgress<int>)progress).Report));
      note.Text = "Texto conferido no Bloco de Notas. O arquivo ainda não foi salvo nem enviado.";
    }
    catch (OperationCanceledException) { note.Text = "Interrompido. O texto já digitado permanece no documento."; }
    catch (InvalidOperationException e) { note.Text = e.Message; }
    catch { note.Text = "Não foi possível confirmar o editor ou o resultado. A tarefa parou. Confira a janela."; }
    finally
    {
      if (!IsDisposed)
      {
        Native.UnregisterHotKey(Handle, Shortcut);
        current = null; TopMost = false; ClearFrame();
        Bounds = original;
        stop.Bounds = buttonPosition; note.Bounds = statusPosition; frame.Bounds = framePosition;
        foreach (Control c in Controls) c.Visible = true;
        RefreshControls();
      }
    }
  }
}
