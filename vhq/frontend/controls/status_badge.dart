import 'package:flutter/material.dart';

enum BadgeStatus { ready, blocked, running }

class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.status});
  final BadgeStatus status;

  @override
  Widget build(BuildContext context) {
    final label = switch (status) {
      BadgeStatus.ready => 'جاهز',
      BadgeStatus.blocked => 'موقوف',
      BadgeStatus.running => 'قيد التنفيذ',
    };
    final colors = Theme.of(context).colorScheme;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Semantics(
        label: label,
        liveRegion: true,
        child: Padding(
          padding: const EdgeInsetsDirectional.symmetric(horizontal: 10, vertical: 4),
          child: Text(label, softWrap: true, style: TextStyle(color: colors.onSurface)),
        ),
      ),
    );
  }
}
