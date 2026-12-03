import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vhq_ui_attestation/status_badge.dart';

void main() {
  const labels = <BadgeStatus,String>{
    BadgeStatus.ready: 'جاهز',
    BadgeStatus.blocked: 'موقوف',
    BadgeStatus.running: 'قيد التنفيذ',
  };
  for (final entry in labels.entries) {
    testWidgets('visible ' + entry.key.name + ' with live semantics', (tester) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(
        body: Center(child: StatusBadge(status: entry.key)),
      )));
      expect(find.text(entry.value), findsOneWidget);
      expect(find.ancestor(of: find.text(entry.value), matching: find.byWidgetPredicate(
        (w) => w is Semantics && w.properties.label == entry.value && w.properties.liveRegion == true,
      )), findsWidgets);
      expect(Directionality.of(tester.element(find.text(entry.value))), TextDirection.rtl);
    });
  }
  testWidgets('narrow layout with enlarged text', (tester) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: Center(child: SizedBox(
      width: 160, child: MediaQuery(
        data: const MediaQueryData(textScaler: TextScaler.linear(1.4)),
        child: const StatusBadge(status: BadgeStatus.running),
      ),
    )))));
    expect(tester.takeException(), isNull);
    expect(find.text('قيد التنفيذ'), findsOneWidget);
  });
}
