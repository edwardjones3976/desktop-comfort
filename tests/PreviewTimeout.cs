using System;
using System.Diagnostics;
using System.Threading;
// Use a fresh Display and zero throughout so this never acquires the Windows tint.
class PreviewTimeout {
  static void Require(bool value, string message) {
    if (!value) throw new InvalidOperationException(message);
  }
  static void Main() {
    var screen = new Display();
    Require(screen.Warmth()==0 && !screen.Previewing(),"A fresh controller must own nothing.");
    var elapsed = Stopwatch.StartNew();
    screen.TestWarmth(0);
    try {
      screen.BeginDemo(0);
      throw new Exception("Overlapping tests must be rejected.");
    } catch (InvalidOperationException) { }
    Thread.Sleep(2750);
    screen.Demo(0);
    Require(screen.Previewing(),"Test ended early.");
    Console.WriteLine("Test active at {0}ms", elapsed.ElapsedMilliseconds);
    Thread.Sleep(340);
    screen.Demo(0);
    Require(!screen.Previewing(),"Native test did not expire.");
    Console.WriteLine("Test expired by {0}ms", elapsed.ElapsedMilliseconds);
    screen.BeginDemo(0);
    Thread.Sleep(3100);
    screen.Demo(0);
    Require(screen.Previewing(),"Timeline preview cutoff changed.");
    screen.EndDemo();
    Require(!screen.Previewing(),"Cancellation was not honored.");
    Console.WriteLine("Timeline still active at 3.1s and canceled normally.");
  }
}