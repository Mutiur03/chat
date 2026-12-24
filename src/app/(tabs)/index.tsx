import { router } from 'expo-router';
import { View } from 'react-native';
import { ChatList } from '@/components/chat-list';
import { Button, Empty } from '@/components/ui';
import { useColors, useWide } from '@/lib/theme';

export default function Chats() {
  const c = useColors();
  if (!useWide()) return <ChatList />;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Empty title="Your conversations" message="Pick a chat on the left, or start a new one.">
        <Button title="New chat" onPress={() => router.push('/new')} />
      </Empty>
    </View>
  );
}
